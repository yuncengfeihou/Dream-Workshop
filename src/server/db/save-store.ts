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
  SavePersonaSnapshot,
  SavePersonaSource,
  SaveTocEntry,
  StoredDomainEvent,
  TextTransformRule,
  TokenUsageSummary,
  TurnAftermathStatus,
  TurnInspectSnapshot,
  TurnOptionsItem,
  TurnRecord,
  WorldPackMeta,
} from '../../shared/types.js';
import {
  clampReadingOffset,
  sanitizeDraftNote,
  sanitizeDraftText,
  type SaveUiStatePatch,
  type SaveUiStateRecord,
} from '../../shared/ui-state.js';
import { projectWorldState, type ProjectStateContext, type ProjectStateMetaInput } from '../engine/state-projector.js';
import type {
  ActionPluginStateOp,
  ActionPluginStateOpCore,
  AttachmentInvalidationPolicy,
  AttachmentKind,
  PluginTurnStateRecord,
  ProjectedPluginState,
  TurnAttachmentRecord,
} from '../../shared/plugin-types.js';
import { buildConjunctiveFtsQueries, type AliasGroupIndex } from '../engine/recall-primitives.js';
import {
  RecallGraphCache,
  applySafeTailDiversity,
  buildStatisticalPmiGraph,
  runTwoStepHeteroPpr,
  type MemoryGraphRow,
} from '../engine/recall-graph.js';
import { runSchemaInitWithVersionGuard, SAVE_APPLICATION_ID, SAVE_SCHEMA_VERSION } from './schema-version.js';
import { bufferToFloat32, cosineSimilarity, float32ToBuffer } from '../llm/embedding.js';

export type MemoryL1Record = FloorMemoryRecord;

const recallGraphCache = new RecallGraphCache(4);

export function clearRecallGraphCache(): void {
  recallGraphCache.clear();
}

const SAVE_PERSONA_SOURCES: SavePersonaSource[] = [
  'worldpack_default',
  'worldpack_renamed',
  'global_persona',
  'custom',
];

export function normalizeSavePersonaSnapshot(raw: unknown, fallbackName: string): SavePersonaSnapshot {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const source = SAVE_PERSONA_SOURCES.includes(src.source as SavePersonaSource)
    ? (src.source as SavePersonaSource)
    : 'worldpack_default';
  const rawName = typeof src.name === 'string' ? src.name.trim() : '';
  const fallback = typeof fallbackName === 'string' ? fallbackName.trim() : '';
  const out: SavePersonaSnapshot = {
    source,
    name: rawName || fallback || '主角',
    profile: typeof src.profile === 'string' ? src.profile : '',
  };
  if (typeof src.avatarAsset === 'string' && src.avatarAsset.trim()) {
    out.avatarAsset = src.avatarAsset.trim();
  }
  if (typeof src.personaId === 'string' && src.personaId.trim()) {
    out.personaId = src.personaId.trim();
  }
  if (typeof src.initialBaseAge === 'number' && Number.isFinite(src.initialBaseAge)) {
    out.initialBaseAge = Math.max(0, Math.min(10000, Math.round(src.initialBaseAge)));
  }
  return out;
}

interface LineageRecallOptions {
  disableProseFts?: boolean;
  maxFtsBigrams?: number;
  preferredRegion?: string;
  aliasGroups?: AliasGroupIndex;
  entitySurfaceSpans?: string[];
  protagonistName?: string;
  enableGraphPpr?: boolean;
}

interface LineageRecallCandidate {
  record: FloorMemoryRecord;
  rrfScore: number;
  rrfRank: number;
  proseFtsRank?: number;
  conjunctiveRank?: number;
  graphPprRank?: number;
  singleFloor?: boolean;
}

export function getDomainEventLayer(source: StoredDomainEvent['source']): 0 | 1 | 2 {
  if (source === 'system_rule') return 0;
  if (source === 'user_edit') return 2;
  return 1;
}

export interface DomainEventWriteInput {
  payload: DomainEventPayload;
  source: StoredDomainEvent['source'];
  layer?: 0 | 1 | 2;
}

export interface MemoryL2Volume {
  id: string;
  toTurnId: string;
  volumeIndex: number;
  fromTurnIndex: number;
  toTurnIndex: number;
  title: string;
  summaryText: string;
  createdAt: number;
}

export class RevisionConflictError extends Error {
  public readonly code = 'REVISION_CONFLICT';
  public readonly currentRevision: number;

  constructor(message: string, currentRevision: number) {
    super(message);
    this.name = 'RevisionConflictError';
    this.currentRevision = currentRevision;
  }
}

export type AttachmentWriteErrorCode = 'STALE_TARGET' | 'STALE_PROSE_VERSION' | 'INVALID_ATTACHMENT';

export class AttachmentWriteError extends Error {
  public readonly code: AttachmentWriteErrorCode;

  constructor(code: AttachmentWriteErrorCode, message: string) {
    super(message);
    this.name = 'AttachmentWriteError';
    this.code = code;
  }
}

export interface TurnL1CatchupSnapshot {
  turnId: string;
  turnIndex: number;
  elapsedDays: number;
  region?: string;
  presentEntities: string[];
}

export interface TurnL1CatchupSnapshots {
  snapshots: TurnL1CatchupSnapshot[];
  recentWindow: TurnL1CatchupSnapshot[];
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
      runSchemaInitWithVersionGuard(
        this.db,
        {
          label: '存档',
          filePath,
          applicationId: SAVE_APPLICATION_ID,
          expected: SAVE_SCHEMA_VERSION,
        },
        () => this.initSchema(),
      );
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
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
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS turns (
        id TEXT PRIMARY KEY,
        parent_id TEXT UNIQUE REFERENCES turns(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
        turn_index INTEGER NOT NULL UNIQUE CHECK (turn_index >= 0),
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
        aftermath_status TEXT NOT NULL DEFAULT 'pending'
          CHECK (aftermath_status IN ('pending', 'complete', 'failed')),
        created_at INTEGER NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS uq_turns_single_root
        ON turns((1)) WHERE parent_id IS NULL;

      CREATE TABLE IF NOT EXISTS save_meta (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        world_pack_id TEXT NOT NULL,
        preset_id TEXT NOT NULL,
        head_turn_id TEXT NOT NULL
          REFERENCES turns(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
        timeline_revision INTEGER NOT NULL DEFAULT 0,
        content_revision INTEGER NOT NULL DEFAULT 0,
        attachment_revision INTEGER NOT NULL DEFAULT 0,
        opening_id TEXT NOT NULL,
        scenario_id TEXT NOT NULL,
        initial_state_json TEXT NOT NULL,
        persona_json TEXT NOT NULL,
        forked_from_save_id TEXT,
        forked_from_title TEXT,
        forked_from_turn_index INTEGER,
        forked_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS domain_events (
        id TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        layer INTEGER NOT NULL CHECK (layer IN (0, 1, 2)),
        seq INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        source TEXT NOT NULL DEFAULT 'chronicler'
          CHECK (source IN ('system_rule', 'chronicler', 'user_edit')),
        created_at INTEGER NOT NULL,
        UNIQUE(turn_id, layer, seq)
      );

      CREATE INDEX IF NOT EXISTS idx_events_turn ON domain_events(turn_id, layer, seq);

      CREATE TABLE IF NOT EXISTS memory_l1 (
        id TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL UNIQUE REFERENCES turns(id) ON DELETE CASCADE,
        turn_index INTEGER NOT NULL,
        era_date TEXT NOT NULL,
        elapsed_days INTEGER NOT NULL DEFAULT 0,
        location TEXT NOT NULL,
        region TEXT,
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
        to_turn_id TEXT NOT NULL UNIQUE REFERENCES turns(id) ON DELETE CASCADE,
        volume_index INTEGER NOT NULL UNIQUE,
        from_turn_index INTEGER NOT NULL CHECK (from_turn_index >= 0),
        to_turn_index INTEGER NOT NULL CHECK (to_turn_index >= from_turn_index),
        title TEXT NOT NULL CHECK (length(trim(title)) > 0),
        summary_text TEXT NOT NULL CHECK (length(trim(summary_text)) > 0),
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS turn_routing_cache (
        turn_id TEXT PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE,
        scores_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS turn_inspect_snapshots (
        turn_id TEXT PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE,
        snapshot_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bookmarks (
        id TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL UNIQUE REFERENCES turns(id) ON DELETE CASCADE,
        note TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bookmarks_created ON bookmarks(created_at DESC);

      CREATE TABLE IF NOT EXISTS copilot_topics (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        anchor_turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_copilot_topics_updated ON copilot_topics(updated_at DESC);

      CREATE TABLE IF NOT EXISTS copilot_messages (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL REFERENCES copilot_topics(id) ON DELETE CASCADE,
        anchor_turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        thinking_text TEXT,
        thinking_ms INTEGER,
        meta_json TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_copilot_topic ON copilot_messages(topic_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS save_ui_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        reading_turn_id TEXT REFERENCES turns(id) ON DELETE SET NULL,
        reading_offset INTEGER NOT NULL DEFAULT 0,
        reading_at_bottom INTEGER NOT NULL DEFAULT 1,
        draft_text TEXT NOT NULL DEFAULT '',
        draft_director_note TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      );

      -- v0.16 应用插件：时间线绑定状态（事件溯源，沿 turns.turn_index 线性父血统重放）
      CREATE TABLE IF NOT EXISTS plugin_turn_states (
        id TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        plugin_id TEXT NOT NULL,
        state_key TEXT NOT NULL,
        op TEXT NOT NULL CHECK (op IN ('set', 'remove')),
        value_json TEXT,
        prompt_text TEXT,
        expires_after_turn_index INTEGER,
        seq INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE(turn_id, plugin_id, seq)
      );

      CREATE INDEX IF NOT EXISTS idx_plugin_turn_states_lookup
        ON plugin_turn_states(turn_id, plugin_id, seq);

      -- v0.16 应用插件：回合附件（小剧场 HTML/Markdown/JSON 直存库内，大图/音频存 .media/ 仅记文件名与字节数）
      CREATE TABLE IF NOT EXISTS turn_attachments (
        id TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        turn_prose_version INTEGER NOT NULL,
        plugin_id TEXT NOT NULL,
        slot_key TEXT,
        kind TEXT NOT NULL CHECK (kind IN ('image', 'audio', 'sandboxed_html', 'markdown', 'json')),
        invalidation_policy TEXT NOT NULL DEFAULT 'prose_bound'
          CHECK (invalidation_policy IN ('prose_bound', 'turn_bound')),
        title TEXT,
        mime_type TEXT,
        text_content TEXT,
        json_data TEXT,
        media_file TEXT,
        media_bytes INTEGER,
        meta_json TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_turn_attachments_turn
        ON turn_attachments(turn_id, created_at ASC);

      CREATE UNIQUE INDEX IF NOT EXISTS uq_turn_attachments_slot
        ON turn_attachments(plugin_id, turn_id, slot_key) WHERE slot_key IS NOT NULL;

      -- v0.16 应用插件：存档级非剧情配置 KV（严禁存放随时间线演进的玩法状态）
      CREATE TABLE IF NOT EXISTS plugin_save_kv (
        plugin_id TEXT NOT NULL,
        kv_key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (plugin_id, kv_key)
      );

      CREATE TRIGGER IF NOT EXISTS trg_turns_after_delete
      AFTER DELETE ON turns BEGIN
        DELETE FROM turns_prose_fts WHERE turn_id = OLD.id;
        DELETE FROM memory_l1_fts WHERE turn_id = OLD.id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_memory_l1_after_delete
      AFTER DELETE ON memory_l1 BEGIN
        DELETE FROM memory_l1_fts WHERE memory_id = OLD.id;
      END;
    `);
  }

  public checkForeignKeys(): Array<Record<string, unknown>> {
    return this.db.prepare('PRAGMA foreign_key_check').all() as Array<Record<string, unknown>>;
  }

  private assertForeignKeysCleanNoTx(): void {
    const violations = this.checkForeignKeys();
    if (violations.length > 0) {
      throw new Error(`Foreign key integrity check failed: ${JSON.stringify(violations[0])}`);
    }
  }

  public assertLinearTimeline(): { headTurnId: string; turnCount: number; revision: number } {
    const meta = this.getMeta();
    const totalRow = this.db.prepare('SELECT COUNT(*) AS c FROM turns').get() as { c: number };
    const total = Number(totalRow?.c || 0);
    const lineage = this.getLineageTurnIds(meta.headTurnId);
    if (lineage.length !== total) {
      throw new Error(`Linear timeline violation: turns=${total}, lineage(${meta.headTurnId})=${lineage.length}`);
    }
    for (let i = 0; i < lineage.length; i += 1) {
      if (lineage[i].turnIndex !== i) {
        throw new Error(`Linear timeline index gap at step ${i}: got ${lineage[i].turnIndex}`);
      }
      if (i === 0 && lineage[i].parentId !== null) {
        throw new Error('Root turn must have parentId = null');
      }
      if (i > 0 && lineage[i].parentId !== lineage[i - 1].id) {
        throw new Error(`Broken parent link at turnIndex=${i}`);
      }
    }
    return { headTurnId: meta.headTurnId, turnCount: total, revision: meta.timelineRevision };
  }


  private syncTurnProseFts(turnId: string, userInput: string, proseText: string): void {
    this.db.prepare('DELETE FROM turns_prose_fts WHERE turn_id = ?').run(turnId);
    this.db
      .prepare('INSERT INTO turns_prose_fts (turn_id, bigrams) VALUES (?, ?)')
      .run(turnId, toChineseBigrams(`${userInput || ''}\n${proseText || ''}`));
  }

  private bumpContentRevisionNoTx(now = Date.now()): void {
    this.db
      .prepare('UPDATE save_meta SET content_revision = content_revision + 1, updated_at = ?')
      .run(now);
  }

  public initNewSave(params: {
    id: string;
    title: string;
    worldPackId: string;
    presetId: string;
    openingId: string;
    scenarioId?: string;
    openingProse: string;
    initialState: LiveWorldState;
    persona?: SavePersonaSnapshot;
  }): { meta: SaveMeta; rootTurn: TurnRecord } {
    const now = Date.now();
    const rootTurnId = `turn_${crypto.randomBytes(6).toString('hex')}`;
    const persona = normalizeSavePersonaSnapshot(
      params.persona ?? {
        source: 'worldpack_default',
        name: params.initialState.protagonist.name,
        profile: '',
      },
      params.initialState.protagonist.name,
    );

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO turns (
            id, parent_id, turn_index, user_input, action_intent_json,
            prose_text, director_json, options_json, guardrail_json,
            activated_lore_json, metrics_json, aftermath_status, created_at
          ) VALUES (?, NULL, 0, '', NULL, ?, NULL, '[]', '[]', '[]', '{}', 'complete', ?)`,
        )
        .run(rootTurnId, params.openingProse, now);

      this.db
        .prepare(
          `INSERT INTO save_meta (
            id, title, world_pack_id, preset_id, head_turn_id, timeline_revision, content_revision,
            opening_id, scenario_id, initial_state_json, persona_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.id,
          params.title,
          params.worldPackId,
          params.presetId,
          rootTurnId,
          params.openingId,
          params.scenarioId || 'scenario_default',
          JSON.stringify(params.initialState),
          JSON.stringify(persona),
          now,
          now,
        );

      this.db
        .prepare(
          `INSERT INTO save_ui_state (
            id, reading_turn_id, reading_offset, reading_at_bottom, draft_text, draft_director_note, updated_at
          ) VALUES (1, ?, 0, 1, '', '', ?)`,
        )
        .run(rootTurnId, now);

      this.syncTurnProseFts(rootTurnId, '', params.openingProse);
      this.assertForeignKeysCleanNoTx();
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
    const personaRaw = JSON.parse(String(r.persona_json ?? '{}')) as unknown;
    const rawPersonaName =
      personaRaw && typeof personaRaw === 'object' && !Array.isArray(personaRaw)
        ? String((personaRaw as Record<string, unknown>).name ?? '').trim()
        : '';
    let fallbackName = rawPersonaName;
    if (!fallbackName) {
      const parsedState = JSON.parse(String(r.initial_state_json ?? '{}')) as {
        protagonist?: { name?: unknown };
      };
      fallbackName =
        typeof parsedState?.protagonist?.name === 'string' ? parsedState.protagonist.name : '';
    }
    return {
      id: String(r.id),
      title: String(r.title),
      worldPackId: String(r.world_pack_id),
      presetId: String(r.preset_id),
      headTurnId: String(r.head_turn_id),
      timelineRevision: Number(r.timeline_revision ?? 0),
      contentRevision: Number(r.content_revision ?? 0),
      attachmentRevision: Number(r.attachment_revision ?? 0),
      openingId: String(r.opening_id),
      scenarioId: String(r.scenario_id),
      persona: normalizeSavePersonaSnapshot(personaRaw, fallbackName),
      forkedFromSaveId: r.forked_from_save_id ? String(r.forked_from_save_id) : null,
      forkedFromTitle: r.forked_from_title ? String(r.forked_from_title) : null,
      forkedFromTurnIndex:
        r.forked_from_turn_index !== null && r.forked_from_turn_index !== undefined
          ? Number(r.forked_from_turn_index)
          : null,
      forkedAt: r.forked_at !== null && r.forked_at !== undefined ? Number(r.forked_at) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  /** 存档冻结身份快照（建档后不可变；分叉 / 切换开场白 / 回滚均完整保留） */
  public getPersonaSnapshot(): SavePersonaSnapshot {
    return this.getMeta().persona;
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
    scenarioId?: string;
    openingProse: string;
    initialState: LiveWorldState;
    title?: string;
    expectedRevision?: number;
  }): { meta: SaveMeta; rootTurn: TurnRecord; removedMediaFiles: string[] } {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const curMeta = this.getMeta();
      if (
        params.expectedRevision !== undefined &&
        curMeta.timelineRevision !== params.expectedRevision
      ) {
        throw new RevisionConflictError(
          `时间线已变更（期望 revision=${params.expectedRevision}，当前=${curMeta.timelineRevision}）`,
          curMeta.timelineRevision,
        );
      }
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
      const mediaRows = this.db
        .prepare('SELECT media_file FROM turn_attachments WHERE turn_id = ? AND media_file IS NOT NULL')
        .all(root.id) as Array<{ media_file: string }>;
      const removedMediaFiles = mediaRows.map((r) => String(r.media_file));
      const now = Date.now();
      const nextScenarioId = params.scenarioId?.trim() || curMeta.scenarioId;
      if (params.title?.trim()) {
        this.db
          .prepare(
            'UPDATE save_meta SET opening_id = ?, scenario_id = ?, initial_state_json = ?, title = ?, timeline_revision = timeline_revision + 1, content_revision = content_revision + 1, updated_at = ?',
          )
          .run(params.openingId, nextScenarioId, JSON.stringify(params.initialState), params.title.trim(), now);
      } else {
        this.db
          .prepare(
            'UPDATE save_meta SET opening_id = ?, scenario_id = ?, initial_state_json = ?, timeline_revision = timeline_revision + 1, content_revision = content_revision + 1, updated_at = ?',
          )
          .run(params.openingId, nextScenarioId, JSON.stringify(params.initialState), now);
      }
      // 切换开场白等价于重置第 0 回起点：清空锚定在旧序幕上的状态事件、记忆、收藏、Copilot 话题、插件状态/附件及草稿
      this.db.prepare('DELETE FROM domain_events WHERE turn_id = ?').run(root.id);
      this.db.prepare('DELETE FROM bookmarks WHERE turn_id = ?').run(root.id);
      this.db.prepare('DELETE FROM memory_l1 WHERE turn_id = ?').run(root.id);
      this.db.prepare('DELETE FROM copilot_topics WHERE anchor_turn_id = ?').run(root.id);
      this.db.prepare('DELETE FROM plugin_turn_states WHERE turn_id = ?').run(root.id);
      this.db.prepare('DELETE FROM turn_attachments WHERE turn_id = ?').run(root.id);
      this.db
        .prepare(
          "UPDATE save_ui_state SET reading_turn_id = ?, reading_offset = 0, reading_at_bottom = 1, draft_text = '', draft_director_note = '', updated_at = ? WHERE id = 1",
        )
        .run(root.id, now);
      this.db
        .prepare('UPDATE turns SET prose_text = ?, prose_version = prose_version + 1 WHERE id = ?')
        .run(params.openingProse, root.id);
      this.syncTurnProseFts(root.id, '', params.openingProse);
      this.assertForeignKeysCleanNoTx();
      this.db.exec('COMMIT');
      return { meta: this.getMeta(), rootTurn: this.getTurn(root.id)!, removedMediaFiles };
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
    const rawStatus = String(r.aftermath_status || 'pending');
    const aftermathStatus: TurnAftermathStatus =
      rawStatus === 'complete' || rawStatus === 'failed' ? rawStatus : 'pending';
    return {
      id: String(r.id),
      parentId: r.parent_id ? String(r.parent_id) : null,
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
      aftermathStatus,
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
      region: r.region ? String(r.region) : undefined,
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

  public getTurnL1SnapshotsForCatchup(parentTurnId: string): TurnL1CatchupSnapshots {
    if (!parentTurnId) return { snapshots: [], recentWindow: [] };
    const rows = this.db.prepare(
      `WITH RECURSIVE chain(id, parent_id, turn_index) AS (
         SELECT id, parent_id, turn_index FROM turns WHERE id = ?
         UNION ALL
         SELECT t.id, t.parent_id, t.turn_index
         FROM turns t JOIN chain ON t.id = chain.parent_id
         WHERE chain.parent_id IS NOT NULL
       )
       SELECT chain.id AS turn_id, chain.turn_index, m.elapsed_days, m.region, m.entities_json
       FROM chain JOIN memory_l1 m ON m.turn_id = chain.id
       WHERE m.source != 'user_deleted'
       ORDER BY chain.turn_index ASC`,
    ).all(parentTurnId) as Array<Record<string, unknown>>;
    const snapshots = rows.map((row) => ({
      turnId: String(row.turn_id),
      turnIndex: Number(row.turn_index),
      elapsedDays: Number(row.elapsed_days ?? 0),
      region: row.region ? String(row.region) : undefined,
      presentEntities: JSON.parse(String(row.entities_json || '[]')) as string[],
    }));
    return { snapshots, recentWindow: snapshots.slice(-2) };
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

  public getLineageLocationHistory(
    targetTurnId?: string,
  ): Array<{ location?: string; region?: string }> {
    const lineage = this.getLineageTurnIds(targetTurnId);
    if (lineage.length === 0) return [];
    const orderByTurnId = new Map<string, number>();
    lineage.forEach((n, idx) => orderByTurnId.set(n.id, idx));
    const rows = this.queryInChunks(
      lineage.map((n) => n.id),
      (chunk, ph) =>
        this.db
          .prepare(
            `SELECT turn_id, layer, seq,
                    json_extract(payload_json, '$.location') AS loc,
                    json_extract(payload_json, '$.region') AS reg
             FROM domain_events
             WHERE turn_id IN (${ph})
               AND enabled = 1
               AND json_extract(payload_json, '$.type') = 'CLOCK_ADVANCED'`,
          )
          .all(...chunk) as Array<{ turn_id: string; layer: number; seq: number; loc: unknown; reg: unknown }>,
    );
    rows.sort(
      (a, b) =>
        (orderByTurnId.get(String(a.turn_id)) ?? 0) - (orderByTurnId.get(String(b.turn_id)) ?? 0) ||
        Number(a.layer || 0) - Number(b.layer || 0) ||
        Number(a.seq || 0) - Number(b.seq || 0),
    );
    return rows
      .map((r) => ({
        location: typeof r.loc === 'string' && r.loc.trim() ? r.loc.trim() : undefined,
        region: typeof r.reg === 'string' && r.reg.trim() ? r.reg.trim() : undefined,
      }))
      .filter((item) => Boolean(item.location || item.region));
  }

  public getLineageTocEntries(targetTurnId?: string): SaveTocEntry[] {
    const lineage = this.getLineageTurnIds(targetTurnId);
    if (lineage.length === 0) return [];
    const ids = lineage.map((n) => n.id);
    const turnRows = this.queryInChunks(ids, (chunk, ph) =>
      this.db
        .prepare(
          `SELECT id, user_input, prose_text, aftermath_status FROM turns WHERE id IN (${ph})`,
        )
        .all(...chunk) as Array<Record<string, unknown>>,
    );
    const turnById = new Map(turnRows.map((row) => [String(row.id), row]));
    const memRows = this.queryInChunks(ids, (chunk, ph) =>
      this.db
        .prepare(
          `SELECT turn_id, source, summary, arc_tag, era_date, location
           FROM memory_l1 WHERE turn_id IN (${ph})`,
        )
        .all(...chunk) as Array<Record<string, unknown>>,
    );
    const memByTurn = new Map(memRows.map((row) => [String(row.turn_id), row]));
    const bookmarkedIds = new Set(
      (this.db.prepare('SELECT turn_id FROM bookmarks').all() as Array<{ turn_id: string }>).map(
        (row) => String(row.turn_id),
      ),
    );
    const eventsByTurn = this.getTurnEventsBatch(ids, { enabledOnly: true });
    const initialWorld = this.getInitialState()?.world;
    let eraDate = initialWorld?.eraDate || '';
    let location = initialWorld?.location || '';
    const out: SaveTocEntry[] = [];
    for (const node of lineage) {
      const turn = turnById.get(node.id);
      if (!turn) continue;
      const events = eventsByTurn[node.id] || [];
      let hasDeath = false;
      for (const ev of events) {
        if (ev.payload.type === 'CLOCK_ADVANCED') {
          if (ev.payload.eraDate?.trim()) eraDate = ev.payload.eraDate.trim();
          if (ev.payload.location?.trim()) location = ev.payload.location.trim();
        } else if (ev.payload.type === 'ENTITY_DIED') {
          hasDeath = true;
        }
      }
      const mem = memByTurn.get(node.id);
      const deleted = mem?.source === 'user_deleted';
      const rawStatus = String(turn.aftermath_status || 'pending');
      const aftermathStatus: TurnAftermathStatus =
        rawStatus === 'complete' || rawStatus === 'failed' ? rawStatus : 'pending';
      const summary = deleted
        ? '（该回记忆已抹除）'
        : String(mem?.summary || '').trim() || undefined;
      const arcTag = deleted ? undefined : String(mem?.arc_tag || '').trim() || undefined;
      const memEraDate = String(mem?.era_date || '').trim() || undefined;
      const memLocation = String(mem?.location || '').trim() || undefined;
      out.push({
        turnId: node.id,
        turnIndex: node.turnIndex,
        userInputPreview: String(turn.user_input || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        prosePreview: deleted
          ? ''
          : String(turn.prose_text || '').replace(/\s+/g, ' ').trim().slice(0, 120),
        ...(summary ? { summary } : {}),
        ...(arcTag ? { arcTag } : {}),
        ...(eraDate || memEraDate ? { eraDate: eraDate || memEraDate } : {}),
        ...(location || memLocation ? { location: location || memLocation } : {}),
        bookmarked: bookmarkedIds.has(node.id),
        ...(hasDeath ? { hasDeath: true } : {}),
        aftermathStatus,
      });
    }
    return out;
  }

  public getLineageTurns(targetTurnId?: string, limit?: number): TurnRecord[] {
    const ids = this.getLineageTurnIds(targetTurnId, limit).map((n) => n.id);
    return this.getTurnsByIds(ids);
  }

  public getAllTurnsTree(): Array<{
    id: string;
    parentId: string | null;
    turnIndex: number;
    aftermathStatus: TurnAftermathStatus;
    userInputPreview: string;
    prosePreview: string;
    createdAt: number;
  }> {
    const rows = this.db
      .prepare(
        `SELECT id, parent_id, turn_index, aftermath_status,
                substr(user_input, 1, 60) AS user_input_preview,
                substr(prose_text, 1, 120) AS prose_preview,
                created_at
         FROM turns
         ORDER BY turn_index ASC, created_at ASC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const rawStatus = String(r.aftermath_status || 'pending');
      const aftermathStatus: TurnAftermathStatus =
        rawStatus === 'complete' || rawStatus === 'failed' ? rawStatus : 'pending';
      return {
        id: String(r.id),
        parentId: r.parent_id ? String(r.parent_id) : null,
        turnIndex: Number(r.turn_index),
        aftermathStatus,
        userInputPreview: String(r.user_input_preview || ''),
        prosePreview: String(r.prose_preview || '').replace(/\s+/g, ' ').slice(0, 80),
        createdAt: Number(r.created_at),
      };
    });
  }

  public appendTurn(params: {
    parentId: string;
    userInput: string;
    actionIntent: ActionIntent | null;
    proseText: string;
    thinkingText?: string;
    thinkingMs?: number;
    directorSheet: DirectorBeatSheet | null;
    activatedLoreIds: string[];
    metrics: TokenUsageSummary;
    routingScores?: Record<string, number>;
    inspectSnapshot?: TurnInspectSnapshot;
    initialSystemEvents?: DomainEventWriteInput[];
    expectedRevision?: number;
    clearDraft?: boolean;
  }): TurnRecord {
    const id = `turn_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const thinkingText = params.thinkingText?.trim()
      ? params.thinkingText.slice(0, 200_000)
      : null;
    const thinkingMs =
      thinkingText && typeof params.thinkingMs === 'number' && Number.isFinite(params.thinkingMs)
        ? Math.max(0, Math.round(params.thinkingMs))
        : null;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const meta = this.getMeta();
      if (params.expectedRevision !== undefined && meta.timelineRevision !== params.expectedRevision) {
        throw new RevisionConflictError(
          `时间线已变更（期望 revision=${params.expectedRevision}，当前=${meta.timelineRevision}）`,
          meta.timelineRevision,
        );
      }
      if (meta.headTurnId !== params.parentId) {
        throw new RevisionConflictError(
          `仅允许从当前末端回合（HEAD=${meta.headTurnId}）继续推进（传入 parentId=${params.parentId}）`,
          meta.timelineRevision,
        );
      }
      const parent = this.getTurn(params.parentId);
      if (!parent) throw new Error(`Parent turn not found: ${params.parentId}`);
      const turnIndex = parent.turnIndex + 1;

      this.db
        .prepare(
          `INSERT INTO turns (
            id, parent_id, turn_index, user_input, action_intent_json,
            prose_text, thinking_text, thinking_ms, director_json, options_json, guardrail_json,
            activated_lore_json, metrics_json, aftermath_status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, 'pending', ?)`,
        )
        .run(
          id,
          params.parentId,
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
      if (params.routingScores) {
        this.db
          .prepare(
            'INSERT INTO turn_routing_cache (turn_id, scores_json) VALUES (?, ?) ON CONFLICT(turn_id) DO UPDATE SET scores_json = excluded.scores_json',
          )
          .run(id, JSON.stringify(params.routingScores));
      }
      if (params.inspectSnapshot) {
        const syncedSnapshot: TurnInspectSnapshot = { ...params.inspectSnapshot, turnId: id };
        this.db
          .prepare(
            'INSERT INTO turn_inspect_snapshots (turn_id, snapshot_json, created_at) VALUES (?, ?, ?) ON CONFLICT(turn_id) DO UPDATE SET snapshot_json = excluded.snapshot_json, created_at = excluded.created_at',
          )
          .run(id, JSON.stringify(syncedSnapshot), syncedSnapshot.createdAt || now);
      }
      if (params.initialSystemEvents && params.initialSystemEvents.length > 0) {
        this.appendDomainEventsNoTx(id, params.initialSystemEvents);
      }
      this.insertPluginStateOpsNoTx(id, params.actionIntent?.pluginStateOps, null, now);

      this.db
        .prepare(
          'UPDATE save_meta SET head_turn_id = ?, timeline_revision = timeline_revision + 1, content_revision = content_revision + 1, updated_at = ?',
        )
        .run(id, now);

      if (params.clearDraft !== false) {
        this.db
          .prepare(
            "UPDATE save_ui_state SET reading_turn_id = ?, reading_offset = 0, reading_at_bottom = 1, draft_text = '', draft_director_note = '', updated_at = ? WHERE id = 1",
          )
          .run(id, now);
      } else {
        this.db
          .prepare(
            'UPDATE save_ui_state SET reading_turn_id = ?, reading_offset = 0, reading_at_bottom = 1, updated_at = ? WHERE id = 1',
          )
          .run(id, now);
      }

      this.assertForeignKeysCleanNoTx();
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
      aftermathStatus?: TurnAftermathStatus;
    },
  ): void {
    const cur = this.getTurn(turnId);
    if (!cur) return;
    const nextStatus = patch.aftermathStatus ?? cur.aftermathStatus;
    this.db
      .prepare('UPDATE turns SET options_json = ?, guardrail_json = ?, aftermath_status = ? WHERE id = ?')
      .run(
        JSON.stringify(patch.options ?? cur.options),
        JSON.stringify(patch.guardrailAlerts ?? cur.guardrailAlerts),
        nextStatus,
        turnId,
      );
  }

  public updateTurnAftermath(
    turnId: string,
    patch: {
      options?: TurnOptionsItem[];
      guardrailAlerts?: GuardrailAlert[];
      aftermathStatus?: TurnAftermathStatus;
    },
  ): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.updateTurnAftermathNoTx(turnId, patch);
      this.bumpContentRevisionNoTx();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public markTurnAftermathFailed(turnId: string): void {
    this.db
      .prepare("UPDATE turns SET aftermath_status = 'failed' WHERE id = ?")
      .run(turnId);
  }

  /**
   * 唯一时间线后缀截断内核（必须在已开启的写事务内调用）：
   * 先切 HEAD 与 UI reading/draft 状态，再单语句 DELETE FROM turns WHERE turn_index >= cutTurnIndex，
   * 依靠 turns.parent_id NO ACTION DEFERRABLE + 派生表 CASCADE + FTS AFTER DELETE 触发器统一清理。
   */
  private truncateTimelineFromTurnTxn(params: {
    cutTurnIndex: number;
    newHeadTurnId: string;
    nextRevision: number;
    readingTurnId: string | null;
    restoreDraft?: { text: string; directorNote: string };
    clearDraft?: boolean;
    now: number;
  }): { removedTurnIds: string[]; removedMediaFiles: string[] } {
    const toRemoveRows = this.db
      .prepare('SELECT id FROM turns WHERE turn_index >= ? ORDER BY turn_index ASC')
      .all(params.cutTurnIndex) as Array<{ id: string }>;
    const removedTurnIds = toRemoveRows.map((r) => String(r.id));
    const mediaRows = this.db
      .prepare(
        `SELECT DISTINCT ta.media_file AS media_file
         FROM turn_attachments ta JOIN turns t ON t.id = ta.turn_id
         WHERE t.turn_index >= ? AND ta.media_file IS NOT NULL`,
      )
      .all(params.cutTurnIndex) as Array<{ media_file: string }>;
    const removedMediaFiles = mediaRows.map((r) => String(r.media_file));

    this.db
      .prepare(
        'UPDATE save_meta SET head_turn_id = ?, timeline_revision = ?, content_revision = content_revision + 1, updated_at = ?',
      )
      .run(params.newHeadTurnId, params.nextRevision, params.now);

    if (params.restoreDraft) {
      this.db
        .prepare(
          'UPDATE save_ui_state SET reading_turn_id = ?, reading_offset = 0, reading_at_bottom = 1, draft_text = ?, draft_director_note = ?, updated_at = ? WHERE id = 1',
        )
        .run(
          params.readingTurnId,
          sanitizeDraftText(params.restoreDraft.text),
          sanitizeDraftNote(params.restoreDraft.directorNote),
          params.now,
        );
    } else if (params.clearDraft) {
      this.db
        .prepare(
          "UPDATE save_ui_state SET reading_turn_id = ?, reading_offset = 0, reading_at_bottom = 1, draft_text = '', draft_director_note = '', updated_at = ? WHERE id = 1",
        )
        .run(params.readingTurnId, params.now);
    } else {
      this.db
        .prepare(
          'UPDATE save_ui_state SET reading_turn_id = ?, reading_offset = 0, reading_at_bottom = 1, updated_at = ? WHERE id = 1',
        )
        .run(params.readingTurnId, params.now);
    }

    if (removedTurnIds.length > 0) {
      this.db.prepare('DELETE FROM turns WHERE turn_index >= ?').run(params.cutTurnIndex);
    }

    return { removedTurnIds, removedMediaFiles };
  }

  private insertPluginStateOpsNoTx(
    turnId: string,
    ops: Array<ActionPluginStateOp | ActionPluginStateOpCore & { pluginId?: string }> | undefined,
    pluginIdOverride: string | null,
    now: number,
    startSeq = 0,
  ): number {
    if (!ops || ops.length === 0) return startSeq;
    const stmt = this.db.prepare(
      `INSERT INTO plugin_turn_states (
        id, turn_id, plugin_id, state_key, op, value_json, prompt_text,
        expires_after_turn_index, seq, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let seq = startSeq;
    for (const raw of ops) {
      const pluginId = String(
        pluginIdOverride ?? (raw as ActionPluginStateOp).pluginId ?? '',
      ).trim();
      const stateKey = String(raw.stateKey || '').trim().slice(0, 80);
      if (!/^[a-z0-9][a-z0-9_-]{1,47}$/.test(pluginId) || !stateKey) continue;
      const op = raw.op === 'remove' ? 'remove' : 'set';
      seq += 1;
      const valueJson = op === 'set' ? JSON.stringify(raw.value ?? null) : null;
      const promptText =
        op === 'set' && typeof raw.promptText === 'string' && raw.promptText.trim()
          ? raw.promptText.trim().slice(0, 2000)
          : null;
      const expires =
        op === 'set' &&
        typeof raw.expiresAfterTurnIndex === 'number' &&
        Number.isInteger(raw.expiresAfterTurnIndex)
          ? raw.expiresAfterTurnIndex
          : null;
      stmt.run(
        `pts_${crypto.randomBytes(8).toString('hex')}`,
        turnId,
        pluginId,
        stateKey,
        op,
        valueJson,
        promptText,
        expires,
        seq,
        now,
      );
    }
    return seq;
  }

  public deleteTurnAndDescendants(params: {
    turnId: string;
    expectedRevision?: number;
  }): {
    removedTurnIds: string[];
    removedMediaFiles: string[];
    removedCount: number;
    restoredDraft: { text: string; directorNote: string };
    meta: SaveMeta;
    uiState: SaveUiStateRecord;
  } {
    const now = Date.now();
    let removedTurnIds: string[] = [];
    let removedMediaFiles: string[] = [];
    let restoredDraft = { text: '', directorNote: '' };

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const meta = this.getMeta();
      if (params.expectedRevision !== undefined && meta.timelineRevision !== params.expectedRevision) {
        throw new RevisionConflictError(
          `时间线已变更（期望 revision=${params.expectedRevision}，当前=${meta.timelineRevision}）`,
          meta.timelineRevision,
        );
      }
      const target = this.getTurn(params.turnId);
      if (!target) throw new Error(`Turn not found: ${params.turnId}`);
      if (target.turnIndex < 1 || !target.parentId) {
        throw new Error('第 0 回序幕不可删除');
      }
      const parent = this.getTurn(target.parentId);
      if (!parent) throw new Error(`Parent turn not found: ${target.parentId}`);

      restoredDraft = {
        text: sanitizeDraftText(target.userInput),
        directorNote: sanitizeDraftNote(target.actionIntent?.directorNote ?? ''),
      };

      const truncated = this.truncateTimelineFromTurnTxn({
        cutTurnIndex: target.turnIndex,
        newHeadTurnId: parent.id,
        nextRevision: meta.timelineRevision + 1,
        readingTurnId: parent.id,
        restoreDraft: restoredDraft,
        now,
      });
      removedTurnIds = truncated.removedTurnIds;
      removedMediaFiles = truncated.removedMediaFiles;

      this.assertForeignKeysCleanNoTx();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    this.assertLinearTimeline();
    return {
      removedTurnIds,
      removedMediaFiles,
      removedCount: removedTurnIds.length,
      restoredDraft,
      meta: this.getMeta(),
      uiState: this.getSaveUiState(),
    };
  }

  public replaceTurnSuffixAtomic(params: {
    targetTurnId: string;
    expectedParentId: string;
    expectedRevision: number;
    userInput: string;
    actionIntent: ActionIntent | null;
    proseText: string;
    thinkingText?: string;
    thinkingMs?: number;
    directorSheet: DirectorBeatSheet | null;
    activatedLoreIds: string[];
    metrics: TokenUsageSummary;
    routingScores?: Record<string, number>;
    inspectSnapshot?: TurnInspectSnapshot;
    initialSystemEvents?: DomainEventWriteInput[];
  }): {
    newTurn: TurnRecord;
    removedTurnIds: string[];
    removedMediaFiles: string[];
    meta: SaveMeta;
    uiState: SaveUiStateRecord;
  } {
    const newId = `turn_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const thinkingText = params.thinkingText?.trim()
      ? params.thinkingText.slice(0, 200_000)
      : null;
    const thinkingMs =
      thinkingText && typeof params.thinkingMs === 'number' && Number.isFinite(params.thinkingMs)
        ? Math.max(0, Math.round(params.thinkingMs))
        : null;
    let removedTurnIds: string[] = [];
    let removedMediaFiles: string[] = [];

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const meta = this.getMeta();
      if (meta.timelineRevision !== params.expectedRevision) {
        throw new RevisionConflictError(
          `重续期间时间线已被修改（期望 revision=${params.expectedRevision}，当前=${meta.timelineRevision}）`,
          meta.timelineRevision,
        );
      }
      const target = this.getTurn(params.targetTurnId);
      if (!target) {
        throw new Error(`重续目标回合已不存在: ${params.targetTurnId}`);
      }
      if (target.turnIndex < 1 || target.parentId !== params.expectedParentId) {
        throw new RevisionConflictError('重续目标的父回合与预期不一致', meta.timelineRevision);
      }
      const parent = this.getTurn(params.expectedParentId);
      if (!parent) throw new Error(`Parent turn not found: ${params.expectedParentId}`);

      const truncated = this.truncateTimelineFromTurnTxn({
        cutTurnIndex: target.turnIndex,
        newHeadTurnId: parent.id,
        nextRevision: meta.timelineRevision,
        readingTurnId: parent.id,
        clearDraft: true,
        now,
      });
      removedTurnIds = truncated.removedTurnIds;
      removedMediaFiles = truncated.removedMediaFiles;

      this.db
        .prepare(
          `INSERT INTO turns (
            id, parent_id, turn_index, user_input, action_intent_json,
            prose_text, thinking_text, thinking_ms, director_json, options_json, guardrail_json,
            activated_lore_json, metrics_json, aftermath_status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, 'pending', ?)`,
        )
        .run(
          newId,
          parent.id,
          target.turnIndex,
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

      this.syncTurnProseFts(newId, params.userInput, params.proseText);
      if (params.routingScores) {
        this.db
          .prepare(
            'INSERT INTO turn_routing_cache (turn_id, scores_json) VALUES (?, ?) ON CONFLICT(turn_id) DO UPDATE SET scores_json = excluded.scores_json',
          )
          .run(newId, JSON.stringify(params.routingScores));
      }
      if (params.inspectSnapshot) {
        const syncedSnapshot: TurnInspectSnapshot = { ...params.inspectSnapshot, turnId: newId };
        this.db
          .prepare(
            'INSERT INTO turn_inspect_snapshots (turn_id, snapshot_json, created_at) VALUES (?, ?, ?) ON CONFLICT(turn_id) DO UPDATE SET snapshot_json = excluded.snapshot_json, created_at = excluded.created_at',
          )
          .run(newId, JSON.stringify(syncedSnapshot), syncedSnapshot.createdAt || now);
      }
      if (params.initialSystemEvents && params.initialSystemEvents.length > 0) {
        this.appendDomainEventsNoTx(newId, params.initialSystemEvents);
      }
      this.insertPluginStateOpsNoTx(newId, params.actionIntent?.pluginStateOps, null, now);

      this.db
        .prepare(
          'UPDATE save_meta SET head_turn_id = ?, timeline_revision = ?, content_revision = content_revision + 1, updated_at = ?',
        )
        .run(newId, meta.timelineRevision + 1, now);

      this.db
        .prepare(
          "UPDATE save_ui_state SET reading_turn_id = ?, reading_offset = 0, reading_at_bottom = 1, draft_text = '', draft_director_note = '', updated_at = ? WHERE id = 1",
        )
        .run(newId, now);

      this.assertForeignKeysCleanNoTx();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    this.assertLinearTimeline();
    return {
      newTurn: this.getTurn(newId)!,
      removedTurnIds,
      removedMediaFiles,
      meta: this.getMeta(),
      uiState: this.getSaveUiState(),
    };
  }

  public vacuumInto(destPath: string): void {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
    const escaped = destPath.split("'").join("''");
    this.db.exec(`VACUUM INTO '${escaped}'`);
  }

  public configureForkedClone(params: {
    newSaveId: string;
    title: string;
    targetTurnId: string;
    sourceSaveId: string;
    sourceTitle: string;
  }): { meta: SaveMeta; targetTurnIndex: number } {
    const now = Date.now();
    let targetTurnIndex = 0;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const target = this.getTurn(params.targetTurnId);
      if (!target) throw new Error(`Fork target turn not found: ${params.targetTurnId}`);
      targetTurnIndex = target.turnIndex;

      this.db
        .prepare(
          `UPDATE save_meta SET
            id = ?,
            title = ?,
            forked_from_save_id = ?,
            forked_from_title = ?,
            forked_from_turn_index = ?,
            forked_at = ?,
            updated_at = ?`,
        )
        .run(
          params.newSaveId,
          params.title,
          params.sourceSaveId,
          params.sourceTitle,
          targetTurnIndex,
          now,
          now,
        );

      this.truncateTimelineFromTurnTxn({
        cutTurnIndex: targetTurnIndex + 1,
        newHeadTurnId: target.id,
        nextRevision: 0,
        readingTurnId: target.id,
        clearDraft: true,
        now,
      });
      this.db.prepare('UPDATE save_meta SET content_revision = 0').run();

      this.assertForeignKeysCleanNoTx();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    this.assertLinearTimeline();
    return { meta: this.getMeta(), targetTurnIndex };
  }

  public checkpointAndPrepareForMove(): void {
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;');
    this.db.close();
  }

  public getSaveUiState(): SaveUiStateRecord {
    const meta = this.getMeta();
    const row = this.db.prepare('SELECT * FROM save_ui_state WHERE id = 1').get() as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      const now = Date.now();
      this.db
        .prepare(
          `INSERT OR IGNORE INTO save_ui_state (
            id, reading_turn_id, reading_offset, reading_at_bottom, draft_text, draft_director_note, updated_at
          ) VALUES (1, ?, 0, 1, '', '', ?)`,
        )
        .run(meta.headTurnId, now);
      return {
        readingTurnId: meta.headTurnId,
        readingOffset: 0,
        readingAtBottom: true,
        draftText: '',
        draftDirectorNote: '',
        timelineRevision: meta.timelineRevision,
        updatedAt: now,
      };
    }
    const rawTurnId = row.reading_turn_id ? String(row.reading_turn_id) : null;
    const validTurnId = rawTurnId && this.getTurn(rawTurnId) ? rawTurnId : meta.headTurnId;
    return {
      readingTurnId: validTurnId,
      readingOffset: clampReadingOffset(row.reading_offset),
      readingAtBottom: Number(row.reading_at_bottom ?? 1) === 1,
      draftText: sanitizeDraftText(row.draft_text),
      draftDirectorNote: sanitizeDraftNote(row.draft_director_note),
      timelineRevision: meta.timelineRevision,
      updatedAt: Number(row.updated_at || meta.updatedAt),
    };
  }

  public patchSaveUiState(patch: SaveUiStatePatch): SaveUiStateRecord {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const meta = this.getMeta();
      if (
        patch.baseTimelineRevision !== undefined &&
        patch.baseTimelineRevision !== meta.timelineRevision
      ) {
        throw new RevisionConflictError(
          `UI 状态写入已过期（期望 revision=${patch.baseTimelineRevision}，当前=${meta.timelineRevision}）`,
          meta.timelineRevision,
        );
      }

      const cur = this.getSaveUiState();
      let nextReadingTurnId = cur.readingTurnId;
      if (patch.readingTurnId !== undefined) {
        if (patch.readingTurnId === null) {
          nextReadingTurnId = meta.headTurnId;
        } else {
          const exists = this.getTurn(patch.readingTurnId);
          nextReadingTurnId = exists ? patch.readingTurnId : meta.headTurnId;
        }
      }
      const nextOffset =
        patch.readingOffset !== undefined ? clampReadingOffset(patch.readingOffset) : cur.readingOffset;
      const nextAtBottom =
        patch.readingAtBottom !== undefined ? Boolean(patch.readingAtBottom) : cur.readingAtBottom;
      const nextDraftText =
        patch.draftText !== undefined ? sanitizeDraftText(patch.draftText) : cur.draftText;
      const nextDraftNote =
        patch.draftDirectorNote !== undefined
          ? sanitizeDraftNote(patch.draftDirectorNote)
          : cur.draftDirectorNote;

      this.db
        .prepare(
          `INSERT INTO save_ui_state (
            id, reading_turn_id, reading_offset, reading_at_bottom, draft_text, draft_director_note, updated_at
          ) VALUES (1, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            reading_turn_id = excluded.reading_turn_id,
            reading_offset = excluded.reading_offset,
            reading_at_bottom = excluded.reading_at_bottom,
            draft_text = excluded.draft_text,
            draft_director_note = excluded.draft_director_note,
            updated_at = excluded.updated_at`,
        )
        .run(nextReadingTurnId, nextOffset, nextAtBottom ? 1 : 0, nextDraftText, nextDraftNote, now);

      this.assertForeignKeysCleanNoTx();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.getSaveUiState();
  }

  private appendDomainEventsNoTx(
    turnId: string,
    events: DomainEventWriteInput[],
  ): StoredDomainEvent[] {
    if (events.length === 0) return [];
    const maxRows = this.db
      .prepare('SELECT layer, COALESCE(MAX(seq), 0) AS m FROM domain_events WHERE turn_id = ? GROUP BY layer')
      .all(turnId) as Array<{ layer: number; m: number }>;
    const seqByLayer = new Map<0 | 1 | 2, number>([
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    for (const r of maxRows) {
      const l = Number(r.layer) as 0 | 1 | 2;
      if (l === 0 || l === 1 || l === 2) {
        seqByLayer.set(l, Number(r.m || 0));
      }
    }
    const now = Date.now();
    const inserted: StoredDomainEvent[] = [];
    const stmt = this.db.prepare(
      'INSERT INTO domain_events (id, turn_id, layer, seq, payload_json, enabled, source, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
    );
    for (const ev of events) {
      const layer: 0 | 1 | 2 =
        ev.layer === 0 || ev.layer === 1 || ev.layer === 2 ? ev.layer : getDomainEventLayer(ev.source);
      const seq = (seqByLayer.get(layer) ?? 0) + 1;
      seqByLayer.set(layer, seq);
      const id = `ev_${crypto.randomBytes(5).toString('hex')}`;
      stmt.run(id, turnId, layer, seq, JSON.stringify(ev.payload), ev.source, now);
      inserted.push({
        id,
        turnId,
        layer,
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
    events: DomainEventWriteInput[],
  ): StoredDomainEvent[] {
    if (events.length === 0) return [];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const inserted = this.appendDomainEventsNoTx(turnId, events);
      this.bumpContentRevisionNoTx();
      this.db.exec('COMMIT');
      return inserted;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private mapDomainEventRow(r: Record<string, unknown>): StoredDomainEvent {
    const rawLayer = Number(r.layer);
    const layer: 0 | 1 | 2 = rawLayer === 0 || rawLayer === 2 ? rawLayer : 1;
    return {
      id: String(r.id),
      turnId: String(r.turn_id),
      layer,
      seq: Number(r.seq),
      payload: JSON.parse(String(r.payload_json)) as DomainEventPayload,
      enabled: Number(r.enabled) === 1,
      source: String(r.source) as StoredDomainEvent['source'],
      createdAt: Number(r.created_at),
    };
  }

  public getTurnEvents(turnId: string): StoredDomainEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM domain_events WHERE turn_id = ? ORDER BY layer ASC, seq ASC')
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
        .prepare(
          `SELECT * FROM domain_events WHERE turn_id IN (${ph})${enabledFilter} ORDER BY layer ASC, seq ASC`,
        )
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

  public toggleEventEnabled(eventId: string, enabled: boolean): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const res = this.db.prepare('UPDATE domain_events SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, eventId);
      const changed = Number(res.changes || 0) > 0;
      if (changed) this.bumpContentRevisionNoTx();
      this.db.exec('COMMIT');
      return changed;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private replaceTurnAftermathEventsNoTx(
    turnId: string,
    events: DomainEventWriteInput[],
  ): StoredDomainEvent[] {
    // 严格按分层删除：重同步仅替换 layer = 1（chronicler 与后场衍生核销），永久保留 layer = 0（回合诞生确定性事件与手工禁用态）及 layer = 2（user_edit）
    this.db.prepare('DELETE FROM domain_events WHERE turn_id = ? AND layer = 1').run(turnId);
    return this.appendDomainEventsNoTx(turnId, events);
  }

  public replaceTurnAftermathEvents(
    turnId: string,
    events: DomainEventWriteInput[],
  ): StoredDomainEvent[] {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const inserted = this.replaceTurnAftermathEventsNoTx(turnId, events);
      this.bumpContentRevisionNoTx();
      this.db.exec('COMMIT');
      return inserted;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public projectStateAt(
    targetTurnId?: string,
    metaOrCtx?: ProjectStateMetaInput | ProjectStateContext,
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
    return projectWorldState(initial, events, metaOrCtx, canonicalizeName);
  }

  public updateTurnProse(
    turnId: string,
    proseText: string,
    options?: { clearGuardrailAlerts?: boolean },
  ): TurnRecord | null {
    const cur = this.getTurn(turnId);
    if (!cur) return null;
    this.db.exec('BEGIN IMMEDIATE');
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
      this.bumpContentRevisionNoTx();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.getTurn(turnId);
  }

  /**
   * Batch 6A：档内全文检索（v0.5 线性时间线，支持按 targetTurnId 祖先前缀隔离）。
   * 单走 turns_prose_fts（bigram AND 粗筛 → 零命中回退 OR；单字查询回表 instr 兜底），
   * 命中后回表原文用 indexOf 计算高亮区间，绝不直接输出 FTS5 snippet()。
   */
  public searchProse(params: {
    q: string;
    limit: number;
    targetTurnId?: string;
    matchIn?: 'all' | 'prose' | 'user';
    bookmarkedOnly?: boolean;
  }): ProseSearchResult {
    const rawQuery = params.q.trim().slice(0, 120);
    const tokens = Array.from(
      new Set(rawQuery.split(/\s+/).map((t) => t.trim()).filter(Boolean)),
    ).slice(0, 6);
    const scope: ProseSearchResult['scope'] = 'lineage';
    const limit = Math.max(1, Math.min(100, Math.floor(params.limit || 30)));
    const matchIn: 'all' | 'prose' | 'user' =
      params.matchIn === 'prose' || params.matchIn === 'user' ? params.matchIn : 'all';
    if (tokens.length === 0) {
      return { query: rawQuery, scope, total: 0, hasMore: false, hits: [] };
    }

    const meta = this.getMeta();
    const headId = params.targetTurnId || meta.headTurnId;
    const lineageNodes = this.getLineageTurnIds(headId);
    const lineageSet = new Set(lineageNodes.map((n) => n.id));
    const deletedTurnIds = new Set(
      (
        this.db.prepare("SELECT turn_id FROM memory_l1 WHERE source = 'user_deleted'").all() as Array<{
          turn_id: string;
        }>
      ).map((row) => String(row.turn_id)),
    );
    let bookmarkedTurnIds: Set<string> | null = null;
    if (params.bookmarkedOnly) {
      bookmarkedTurnIds = new Set(
        (this.db.prepare('SELECT turn_id FROM bookmarks').all() as Array<{ turn_id: string }>)
          .map((row) => String(row.turn_id))
          .filter((id) => lineageSet.has(id) && !deletedTurnIds.has(id)),
      );
      if (bookmarkedTurnIds.size === 0) {
        return { query: rawQuery, scope, total: 0, hasMore: false, hits: [] };
      }
    }
    const allowUser = matchIn !== 'prose';
    const allowProse = matchIn !== 'user';

    let candidateIds: string[] = [];
    const hasMultiCharToken = tokens.some((t) => Array.from(t).length >= 2);
    if (bookmarkedTurnIds !== null) {
      candidateIds = Array.from(bookmarkedTurnIds);
    } else if (matchIn === 'user') {
      const userConditions = tokens
        .map(() => 'instr(lower(turns.user_input), lower(?)) > 0')
        .join(' OR ');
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
           WHERE ${userConditions}`,
        )
        .all(headId, ...tokens) as Array<{ id: string }>;
      candidateIds = rows.map((r) => String(r.id));
    } else if (!hasMultiCharToken) {
      const anchorToken = tokens[0];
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
      const bigrams = Array.from(
        new Set(tokens.flatMap((t) => toChineseBigrams(t).split(/\s+/).filter(Boolean))),
      ).slice(0, 64);
      if (bigrams.length > 0) {
        const candidateLimit = Math.min(600, Math.max(limit * 8, 80));
        const matchStmt = this.db.prepare(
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
        );
        const runMatch = (op: 'AND' | 'OR'): Array<{ turn_id: string }> => {
          const query = bigrams.map((t) => `"${t.replace(/"/g, '')}"`).join(` ${op} `);
          try {
            return matchStmt.all(headId, query, candidateLimit) as Array<{ turn_id: string }>;
          } catch {
            return [];
          }
        };
        let rows = runMatch('AND');
        if (rows.length === 0) rows = runMatch('OR');
        candidateIds = rows.map((r) => String(r.turn_id));
      }
    }

    const scored: Array<{ exact: number; hit: ProseSearchHit }> = [];
    for (const turn of this.getTurnsByIds(candidateIds)) {
      if (!lineageSet.has(turn.id)) continue;
      if (deletedTurnIds.has(turn.id)) continue;
      if (bookmarkedTurnIds && !bookmarkedTurnIds.has(turn.id)) continue;
      const userHay = allowUser ? turn.userInput || '' : '';
      const proseHay = allowProse ? turn.proseText || '' : '';
      const userAll = allowUser && tokens.every((t) => this.indexOfForSearch(userHay, t) >= 0);
      const proseAll = allowProse && tokens.every((t) => this.indexOfForSearch(proseHay, t) >= 0);
      const userAny = allowUser && tokens.some((t) => this.indexOfForSearch(userHay, t) >= 0);
      const proseAny = allowProse && tokens.some((t) => this.indexOfForSearch(proseHay, t) >= 0);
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
        allowProse && allowUser && userAny && proseAny ? 'both' : useProse ? 'prose' : 'user';
      scored.push({
        exact: (useProse ? proseAll : userAll) ? 0 : 1,
        hit: {
          turnId: turn.id,
          turnIndex: turn.turnIndex,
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
    const rows = this.db
      .prepare(
        `SELECT b.id, b.turn_id, b.note, b.tags_json, b.created_at,
                t.turn_index,
                substr(t.user_input, 1, 80) AS user_input_preview,
                substr(t.prose_text, 1, 120) AS prose_preview
         FROM bookmarks b JOIN turns t ON t.id = b.turn_id
         ORDER BY b.created_at DESC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows
      .filter((r) => lineageSet.has(String(r.turn_id)))
      .map((r) => ({
        ...this.mapBookmarkRow(r),
        turnIndex: Number(r.turn_index),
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
      lines.push(turn.turnIndex === 0 ? '## 序幕' : `## 第 ${turn.turnIndex} 回`);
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
    metaOrCtx?: (ProjectStateMetaInput & Pick<WorldPackMeta, 'uiExtensions'>) | (ProjectStateContext & { uiExtensions?: WorldPackMeta['uiExtensions'] }),
    textRules: TextTransformRule[] = DEFAULT_GLOBAL_TEXT_RULES,
  ): string {
    const lineage = this.getLineageTurns(targetTurnId);
    const saveMeta = this.getMeta();
    const state = this.projectStateAt(targetTurnId, metaOrCtx);
    const uiExtensions =
      metaOrCtx && 'meta' in metaOrCtx
        ? (metaOrCtx.meta as Pick<WorldPackMeta, 'uiExtensions'> | undefined)?.uiExtensions ?? metaOrCtx.uiExtensions
        : (metaOrCtx as Pick<WorldPackMeta, 'uiExtensions'> | undefined)?.uiExtensions;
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
      lines.push(degradeProseToMarkdown(t.proseText, textRules, uiExtensions));
      lines.push('');
      lines.push('---');
      lines.push('');
    }
    return lines.join('\n');
  }

  // ==================== Batch 6C：外置大脑（聚合外键约束） ====================

  private mapCopilotTopicRow(r: Record<string, unknown>): CopilotTopicRecord {
    return {
      id: String(r.id),
      title: String(r.title),
      anchorTurnId: String(r.anchor_turn_id),
      anchorTurnIndex: Number(r.anchor_turn_index ?? 0),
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
      anchorTurnId: String(r.anchor_turn_id),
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
        `SELECT cp.id, cp.title, cp.anchor_turn_id, cp.created_at, cp.updated_at,
                t.turn_index AS anchor_turn_index
         FROM copilot_topics cp
         INNER JOIN turns t ON t.id = cp.anchor_turn_id
         ORDER BY cp.updated_at DESC, cp.rowid DESC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCopilotTopicRow(r));
  }

  public getCopilotTopic(topicId: string): CopilotTopicRecord | null {
    const r = this.db
      .prepare(
        `SELECT cp.id, cp.title, cp.anchor_turn_id, cp.created_at, cp.updated_at,
                t.turn_index AS anchor_turn_index
         FROM copilot_topics cp
         INNER JOIN turns t ON t.id = cp.anchor_turn_id
         WHERE cp.id = ?`,
      )
      .get(topicId) as Record<string, unknown> | undefined;
    return r ? this.mapCopilotTopicRow(r) : null;
  }

  public createCopilotTopic(params?: {
    title?: unknown;
    anchorTurnId?: string | null;
  }): CopilotTopicRecord {
    const id = `cp_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const title = this.sanitizeCopilotTitle(params?.title);
    const requestedAnchor = params?.anchorTurnId?.trim() || this.getMeta().headTurnId;
    const anchorTurnId = this.getTurn(requestedAnchor)?.id || this.getMeta().headTurnId;
    this.db
      .prepare(
        'INSERT INTO copilot_topics (id, title, anchor_turn_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, title, anchorTurnId, now, now);
    return this.getCopilotTopic(id)!;
  }

  public renameCopilotTopic(topicId: string, title: unknown, anchorTurnId?: string): CopilotTopicRecord | null {
    const cur = this.getCopilotTopic(topicId);
    if (!cur) return null;
    if (anchorTurnId?.trim() && this.getTurn(anchorTurnId.trim())) {
      this.db
        .prepare('UPDATE copilot_topics SET title = ?, anchor_turn_id = ?, updated_at = ? WHERE id = ?')
        .run(this.sanitizeCopilotTitle(title), anchorTurnId.trim(), Date.now(), topicId);
    } else {
      this.db
        .prepare('UPDATE copilot_topics SET title = ?, updated_at = ? WHERE id = ?')
        .run(this.sanitizeCopilotTitle(title), Date.now(), topicId);
    }
    return this.getCopilotTopic(topicId);
  }

  public updateCopilotTopicAnchor(topicId: string, anchorTurnId: string): CopilotTopicRecord | null {
    const cur = this.getCopilotTopic(topicId);
    if (!cur) return null;
    if (!this.getTurn(anchorTurnId)) throw new Error(`Anchor turn not found: ${anchorTurnId}`);
    this.db
      .prepare('UPDATE copilot_topics SET anchor_turn_id = ?, updated_at = ? WHERE id = ?')
      .run(anchorTurnId, Date.now(), topicId);
    return this.getCopilotTopic(topicId);
  }

  public deleteCopilotTopic(topicId: string): boolean {
    const res = this.db.prepare('DELETE FROM copilot_topics WHERE id = ?').run(topicId);
    return Number(res.changes || 0) > 0;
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
    const topic = this.getCopilotTopic(params.topicId);
    if (!topic) throw new Error(`Copilot topic not found: ${params.topicId}`);
    const id = `cm_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const anchorTurnId = params.anchorTurnId?.trim() || topic.anchorTurnId || this.getMeta().headTurnId;
    if (!this.getTurn(anchorTurnId)) {
      throw new Error(`Copilot message anchor turn not found: ${anchorTurnId}`);
    }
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
        anchorTurnId,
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
    patch: { content?: string; meta?: CopilotMessageMeta | null; anchorTurnId?: string },
  ): CopilotMessageRecord | null {
    const cur = this.getCopilotMessage(messageId);
    if (!cur) return null;
    const content =
      patch.content !== undefined ? String(patch.content).slice(0, 200_000) : cur.content;
    const nextAnchor = patch.anchorTurnId?.trim() || cur.anchorTurnId;
    if (patch.anchorTurnId?.trim() && !this.getTurn(nextAnchor)) {
      throw new Error(`Anchor turn not found: ${nextAnchor}`);
    }
    const metaJson =
      patch.meta === undefined
        ? cur.meta
          ? JSON.stringify(cur.meta)
          : null
        : patch.meta === null
          ? null
          : JSON.stringify(patch.meta).slice(0, 200_000);
    this.db
      .prepare(
        'UPDATE copilot_messages SET content = ?, anchor_turn_id = ?, thinking_text = NULL, thinking_ms = NULL, meta_json = ? WHERE id = ?',
      )
      .run(content, nextAnchor, metaJson, messageId);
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
          id, turn_id, turn_index, era_date, elapsed_days, location, region, summary, arc_tag, source,
          entities_json, mentioned_entities_json, locations_json,
          key_actions_json, exact_quotes_json, commitments_json,
          info_transfers_json, notable_details_json, private_notes, embedding, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        rec.turnId,
        rec.turnIndex,
        rec.eraDate,
        elapsedDays,
        rec.location,
        rec.region?.trim() || null,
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
      rec.region || '',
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
      region: rec.region?.trim() || undefined,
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
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = this.upsertFloorMemoryNoTx(rec);
      this.bumpContentRevisionNoTx();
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
    forceOverwriteUserMemory?: boolean;
    events: DomainEventWriteInput[];
    layer0IdempotentEvents?: DomainEventWriteInput[];
    options: TurnOptionsItem[];
    guardrailAlerts: GuardrailAlert[];
    floorMemory?: Omit<FloorMemoryRecord, 'id' | 'createdAt' | 'elapsedDays' | 'source'> & {
      elapsedDays?: number;
      source?: FloorMemorySource;
      embedding?: Float32Array | null;
    };
    pass3Ms?: number;
  }): {
    committed: boolean;
    reason?: 'turn_deleted' | 'version_mismatch';
    events: StoredDomainEvent[];
  } {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare('SELECT prose_version FROM turns WHERE id = ?')
        .get(params.turnId) as { prose_version: number } | undefined;
      if (!row) {
        this.db.exec('ROLLBACK');
        return { committed: false, reason: 'turn_deleted', events: [] };
      }
      if (Number(row.prose_version || 1) !== params.expectedProseVersion) {
        this.db.exec('ROLLBACK');
        return { committed: false, reason: 'version_mismatch', events: [] };
      }

      const layer0Inserted =
        params.layer0IdempotentEvents && params.layer0IdempotentEvents.length > 0
          ? this.appendDomainEventsNoTx(params.turnId, params.layer0IdempotentEvents)
          : [];
      const storedEvents = params.replaceExisting
        ? this.replaceTurnAftermathEventsNoTx(params.turnId, params.events)
        : this.appendDomainEventsNoTx(params.turnId, params.events);
      const allInserted = [...layer0Inserted, ...storedEvents];
      this.updateTurnAftermathNoTx(params.turnId, {
        options: params.options,
        guardrailAlerts: params.guardrailAlerts,
        aftermathStatus: 'complete',
      });
      if (params.floorMemory) {
        // 事务内再次核查人工记忆锁，防止 Pass 3 与玩家手动编辑/抹除并发时覆盖人工记忆
        const curMem = this.db
          .prepare('SELECT source FROM memory_l1 WHERE turn_id = ?')
          .get(params.turnId) as { source: string } | undefined;
        const isUserProtected = curMem?.source === 'user' || curMem?.source === 'user_deleted';
        if (!isUserProtected || params.forceOverwriteUserMemory === true) {
          this.upsertFloorMemoryNoTx(params.floorMemory);
        }
      }
      if (typeof params.pass3Ms === 'number' && Number.isFinite(params.pass3Ms)) {
        const snapRow = this.db
          .prepare('SELECT snapshot_json FROM turn_inspect_snapshots WHERE turn_id = ?')
          .get(params.turnId) as { snapshot_json: string } | undefined;
        if (snapRow?.snapshot_json) {
          try {
            const parsedSnap = JSON.parse(snapRow.snapshot_json) as TurnInspectSnapshot;
            if (parsedSnap && parsedSnap.timings) {
              parsedSnap.timings.pass3Ms = Math.max(0, Math.round(params.pass3Ms));
              this.db
                .prepare('UPDATE turn_inspect_snapshots SET snapshot_json = ? WHERE turn_id = ?')
                .run(JSON.stringify(parsedSnap), params.turnId);
            }
          } catch {
            // ignore malformed historical snapshot
          }
        }
      }
      this.bumpContentRevisionNoTx();
      this.assertForeignKeysCleanNoTx();
      this.db.exec('COMMIT');
      return { committed: true, events: allInserted };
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
    'id, turn_id, turn_index, era_date, elapsed_days, location, region, summary, arc_tag, source, ' +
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
          m.presentEntities.some((e) => e.trim().toLowerCase() === entity) ||
          m.mentionedEntities.some((e) => e.trim().toLowerCase() === entity);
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
        | 'region'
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
      region: patch.region !== undefined ? patch.region?.trim() || undefined : cur.region,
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

    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (hasNewEmbedding) {
        this.db
          .prepare(
            `UPDATE memory_l1 SET
              era_date = ?,
              location = ?,
              region = ?,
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
            next.region || null,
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
              region = ?,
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
            next.region || null,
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
        next.region || '',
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
      this.bumpContentRevisionNoTx();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return this.getFloorMemoryById(memoryId);
  }

  public deleteFloorMemory(memoryId: string, mode: 'suppress' | 'purge' = 'suppress'): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM memory_l1_fts WHERE memory_id = ?').run(memoryId);
      if (mode === 'purge') {
        const res = this.db.prepare('DELETE FROM memory_l1 WHERE id = ?').run(memoryId);
        if (Number(res.changes || 0) > 0) this.bumpContentRevisionNoTx();
        this.db.exec('COMMIT');
        return Number(res.changes || 0) > 0;
      }
      // 默认 suppress 语义：写入轻墓碑（source='user_deleted'），检索不可见且手动重建 L2 时绝不从 proseText 复活旧剧情
      const res = this.db
        .prepare(
          `UPDATE memory_l1 SET
            source = 'user_deleted',
            region = NULL,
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
      if (Number(res.changes || 0) > 0) this.bumpContentRevisionNoTx();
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

  /** 当前血统内已被用户抹除（source='user_deleted'）的回合号集合（仅在内存态，不改库表）。 */
  public getDeletedTurnIndexes(targetTurnId: string): Set<number> {
    const result = new Set<number>();
    if (!targetTurnId) return result;
    const lineage = this.getLineageTurnIds(targetTurnId);
    const byId = new Map(lineage.map((turn) => [turn.id, turn.turnIndex]));
    const rows = this.db
      .prepare("SELECT turn_id FROM memory_l1 WHERE source = 'user_deleted'")
      .all() as Array<{ turn_id: string }>;
    for (const row of rows) {
      const turnIndex = byId.get(row.turn_id);
      if (turnIndex !== undefined && turnIndex > 0) result.add(turnIndex);
    }
    return result;
  }

  public getArchivedMemoriesForProbe(
    targetTurnId: string,
    excludeRecentTurnIds: Set<string>,
  ): FloorMemoryRecord[] {
    const ids = this.getLineageTurnIds(targetTurnId)
      .filter((turn) => turn.turnIndex > 0 && !excludeRecentTurnIds.has(turn.id))
      .map((turn) => turn.id);
    return this.getFloorMemoriesByTurnIds(ids).sort((a, b) => a.turnIndex - b.turnIndex);
  }

  public getLineageProseForTurns(
    targetTurnId: string,
    turnIds?: string[],
    excludeRecentTurnIds?: Set<string>,
  ): Map<string, { turnIndex: number; userInput: string; proseText: string }> {
    const result = new Map<string, { turnIndex: number; userInput: string; proseText: string }>();
    const requested = turnIds ? new Set(turnIds) : undefined;
    if (requested?.size === 0) return result;
    const deleted = this.db.prepare("SELECT turn_id FROM memory_l1 WHERE source = 'user_deleted'")
      .all() as Array<{ turn_id: string }>;
    const deletedIds = new Set(deleted.map((row) => row.turn_id));
    const allowed = this.getLineageTurnIds(targetTurnId).filter((turn) =>
      turn.turnIndex > 0 && !excludeRecentTurnIds?.has(turn.id) &&
      !deletedIds.has(turn.id) && (!requested || requested.has(turn.id)));
    if (allowed.length === 0) return result;
    const rows = this.queryInChunks(allowed.map((turn) => turn.id), (chunk, placeholders) =>
      this.db.prepare(`SELECT id, turn_index, user_input, prose_text FROM turns WHERE id IN (${placeholders})`)
        .all(...chunk) as Array<{ id: string; turn_index: number; user_input: string; prose_text: string }>);
    for (const row of rows) {
      result.set(row.id, {
        turnIndex: Number(row.turn_index),
        userInput: row.user_input,
        proseText: row.prose_text,
      });
    }
    return result;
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
    options?: LineageRecallOptions;
  }): LineageRecallCandidate[] {
    const {
      targetTurnId,
      excludeRecentTurnIds,
      queries,
      focusEntities = [],
      finalLimit,
      options,
    } = params;
    if (queries.length === 0) return [];
    const preferredRegion = options?.preferredRegion?.trim() || '';

    const lineage = this.getLineageTurnIds(targetTurnId);
    const suppressedRows = this.db
      .prepare("SELECT turn_id FROM memory_l1 WHERE source = 'user_deleted'")
      .all() as Array<{ turn_id: string }>;
    const suppressedTurnIds = new Set(suppressedRows.map((r) => r.turn_id));
    const allowedTurnIds = new Set(
      lineage
        .filter((t) => t.turnIndex > 0 && !excludeRecentTurnIds.has(t.id) && !suppressedTurnIds.has(t.id))
        .map((t) => t.id),
    );
    if (allowedTurnIds.size === 0) return [];

    const maxBigrams = options?.maxFtsBigrams ?? 112;
    const regionByTurnId = new Map<string, string>();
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
    const graphRows: MemoryGraphRow[] = [];
    const memoryMetaByTurnId = new Map<string, MemoryGraphRow>();
    const cachedEntityRows: Array<{
      turnId: string;
      turnIndex: number;
      hit: number;
      hasCommitments: boolean;
    }> = [];
    const memoryRows = this.db.prepare(
      "SELECT turn_id, turn_index, entities_json, mentioned_entities_json, locations_json, arc_tag, commitments_json, summary, region FROM memory_l1 WHERE source != 'user_deleted'",
    ).all() as Array<{
        turn_id: string;
        turn_index: number;
        entities_json: string;
        mentioned_entities_json: string;
        locations_json: string;
        arc_tag: string | null;
        commitments_json: string;
        summary: string;
        region: string | null;
      }>;
    for (const row of memoryRows) {
      if (!allowedTurnIds.has(row.turn_id)) continue;
      const present = JSON.parse(row.entities_json || '[]') as string[];
      const mentioned = JSON.parse(row.mentioned_entities_json || '[]') as string[];
      const commits = JSON.parse(row.commitments_json || '[]') as string[];
      if (row.region) regionByTurnId.set(row.turn_id, row.region);
      const graphRow: MemoryGraphRow = {
        turnId: row.turn_id,
        turnIndex: Number(row.turn_index || 0),
        presentEntities: present,
        mentionedEntities: mentioned,
        locations: JSON.parse(row.locations_json || '[]') as string[],
        arcTag: row.arc_tag || '',
        commitments: commits,
        summary: row.summary,
      };
      graphRows.push(graphRow);
      memoryMetaByTurnId.set(row.turn_id, graphRow);
      if (focusSet.size === 0) continue;
      let hit = 0;
      for (const name of present) if (focusSet.has(name)) hit += 2;
      for (const name of mentioned) if (focusSet.has(name)) hit += 1;
      if (hit > 0) {
        cachedEntityRows.push({
          turnId: row.turn_id,
          turnIndex: graphRow.turnIndex,
          hit,
          hasCommitments: commits.length > 0,
        });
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
         AND NOT EXISTS (SELECT 1 FROM memory_l1 m WHERE m.turn_id = l.id AND m.source = 'user_deleted')
       ORDER BY bm25(turns_prose_fts)
       LIMIT ?`,
    );

    const mergedMap = new Map<
      string,
      {
        bestRank: number;
        sumRrf: number;
        bestProseFtsRank?: number;
        bestConjunctiveRank?: number;
        bestVecSim?: number;
        graphPprRank?: number;
        singleFloor?: boolean;
      }
    >();
    const isSingleFloor = (conjunctive?: number, prose?: number, vector?: number) =>
      (conjunctive !== undefined && conjunctive <= 5) ||
      (prose !== undefined && prose <= 3) ||
      (vector !== undefined && vector >= 0.72);

    for (const q of queries) {
      const rrfScores = new Map<string, number>();
      const proseFtsRanks = new Map<string, number>();
      const addRrf = (tid: string, rank: number, weight = 1) => {
        rrfScores.set(tid, (rrfScores.get(tid) || 0) + weight / (60 + rank));
      };

      const ftsLimit = Math.max(80, q.limit * 2);
      const vecLimit = Math.max(64, q.limit * 2);
      const entLimit = Math.max(32, q.limit);
      const conjunctiveRanks = new Map<string, number>();
      const originalPriorityText = q.ftsPriorityText || q.queryText;
      const enrichedAliases: string[] = [];
      const aliasKeys = new Set<string>();
      const registerAliasKey = (term: string) => {
        const key = term.trim().toLowerCase();
        if (key) aliasKeys.add(key);
      };
      for (const entity of focusEntities) registerAliasKey(entity);
      const priorityLower = originalPriorityText.toLowerCase();
      for (const term of options?.aliasGroups?.termToGroup.keys() || []) {
        if (term.length >= 2 && priorityLower.includes(term)) registerAliasKey(term);
      }
      let enrichedLower = originalPriorityText.toLowerCase();
      for (const key of aliasKeys) {
        const group = options?.aliasGroups?.termToGroup.get(key) || [];
        let added = 0;
        for (const alias of group) {
          if (added >= 4) break;
          if (enrichedLower.includes(alias.toLowerCase())) continue;
          enrichedAliases.push(alias);
          enrichedLower += ` ${alias.toLowerCase()}`;
          added += 1;
        }
      }
      const enrichedPriorityText = [originalPriorityText, ...enrichedAliases].join(' ');

      // 路 1：FloorMemory FTS5（SQL CTE 血统前置过滤，杜绝旁支挤出当前分支命中）
      const l1Bigrams = extractFtsBigrams(
        enrichedPriorityText,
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
        const proseBigrams = extractFtsBigrams(enrichedPriorityText, '', maxBigrams);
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

      // 精确 AND 只补充高置信命中，原有 OR 通道始终保留。
      const conjunctive = buildConjunctiveFtsQueries({
        text: originalPriorityText,
        focusEntities,
        aliasGroups: options?.aliasGroups,
        protagonistName: options?.protagonistName,
      });
      const runConjunctive = (
        stmt: ReturnType<DatabaseSync['prepare']>,
        weight: number,
        prose: boolean,
      ) => {
        if (!conjunctive.primaryQuery) return;
        const queries = [conjunctive.primaryQuery];
        if (conjunctive.fallbackTwoGroupQuery) queries.push(conjunctive.fallbackTwoGroupQuery);
        for (const query of queries) {
          try {
            const rows = stmt.all(targetTurnId, query, ...excludeIds, 24) as Array<{ turn_id: string }>;
            let rank = 0;
            for (const row of rows) {
              if (!allowedTurnIds.has(row.turn_id)) continue;
              rank += 1;
              addRrf(row.turn_id, rank, weight);
              conjunctiveRanks.set(row.turn_id, Math.min(conjunctiveRanks.get(row.turn_id) ?? Infinity, rank));
              if (prose) {
                proseFtsRanks.set(row.turn_id, Math.min(proseFtsRanks.get(row.turn_id) ?? Infinity, rank));
              }
            }
            if (rank > 0) break;
          } catch {
            // Malformed FTS syntax only disables this supplemental channel; the OR channels remain intact.
            break;
          }
        }
      };
      runConjunctive(l1FtsStmt, 1.35, false);
      if (!options?.disableProseFts) runConjunctive(proseFtsStmt, 1.30, true);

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

      const allSortedEntries = [...rrfScores.entries()]
        .map(([tid, score]) => {
          const boost =
            preferredRegion && regionByTurnId.get(tid) === preferredRegion ? 1.12 : 1;
          return [tid, score * boost] as [string, number];
        })
        .sort((a, b) => b[1] - a[1]);
      const sortedEntries = allSortedEntries.slice(0, q.limit);
      const sortedIds = new Set(sortedEntries.map(([tid]) => tid));
      const scoreByTurn = new Map(allSortedEntries);
      // 强单路命中先于子查询截断保留，避免低 RRF 的精确深埋回永久丢失。
      const strongIds = new Set([...conjunctiveRanks.keys(), ...proseFtsRanks.keys(), ...vecSimMap.keys()]
        .filter((tid) => isSingleFloor(conjunctiveRanks.get(tid), proseFtsRanks.get(tid), vecSimMap.get(tid))));
      for (const tid of strongIds) {
        if (sortedIds.has(tid)) continue;
        sortedEntries.push([tid, scoreByTurn.get(tid) || 0]);
        sortedIds.add(tid);
      }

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
        const conjunctiveRank = conjunctiveRanks.get(tid);
        const vecSim = vecSimMap.get(tid);
        const singleFloor = isSingleFloor(conjunctiveRank, proseRank, vecSim);
        const prev = mergedMap.get(tid);
        if (!prev) {
          mergedMap.set(tid, {
            bestRank: rrfRank,
            sumRrf: scaledScore,
            bestProseFtsRank: proseRank,
            bestConjunctiveRank: conjunctiveRank,
            bestVecSim: vecSim,
            singleFloor,
          });
        } else {
          prev.bestRank = Math.min(prev.bestRank, rrfRank);
          prev.sumRrf = Math.max(prev.sumRrf, scaledScore) + blendFactor * Math.min(prev.sumRrf, rawScore);
          if (proseRank !== undefined) {
            prev.bestProseFtsRank =
              prev.bestProseFtsRank !== undefined ? Math.min(prev.bestProseFtsRank, proseRank) : proseRank;
          }
          if (conjunctiveRank !== undefined) {
            prev.bestConjunctiveRank = prev.bestConjunctiveRank !== undefined
              ? Math.min(prev.bestConjunctiveRank, conjunctiveRank)
              : conjunctiveRank;
          }
          if (vecSim !== undefined) prev.bestVecSim = Math.max(prev.bestVecSim || 0, vecSim);
          if (singleFloor) prev.singleFloor = true;
        }
      });
    }

    const stageOnePool = [...mergedMap.entries()].sort(
      (a, b) => a[1].bestRank - b[1].bestRank || b[1].sumRrf - a[1].sumRrf,
    );
    if (options?.enableGraphPpr !== false && mergedMap.size > 0) {
      const saveMeta = this.db.prepare('SELECT id, content_revision FROM save_meta LIMIT 1')
        .get() as { id: string; content_revision: number } | undefined;
      if (saveMeta) {
        const excludeKey = [...excludeRecentTurnIds].sort().join(',');
        const cacheKey = `${saveMeta.id}::${targetTurnId}::${saveMeta.content_revision}::${excludeKey}::${options?.protagonistName || ''}`;
        let graph = recallGraphCache.get(cacheKey);
        if (!graph) {
          const protagonistKey = options?.protagonistName?.trim().toLowerCase() || '';
          graph = buildStatisticalPmiGraph(graphRows, {
            protagonistName: options?.protagonistName,
            excludeEntityNames: protagonistKey ? options?.aliasGroups?.termToGroup.get(protagonistKey) : undefined,
          }) || undefined;
          if (graph) recallGraphCache.set(cacheKey, graph);
        }
        if (graph) {
          const seedTurns = stageOnePool.filter(([, meta]) => meta.sumRrf > 0).slice(0, 6)
            .map(([turnId, meta]) => ({ turnId, score: meta.sumRrf }));
          for (const ppr of runTwoStepHeteroPpr({ graph, seedTurns, focusEntities, damping: 0.65, topK: 24 })) {
            const weight = 0.60 / (60 + ppr.rank);
            const existing = mergedMap.get(ppr.turnId);
            if (existing) {
              existing.sumRrf += weight;
              existing.graphPprRank = ppr.rank;
            } else {
              mergedMap.set(ppr.turnId, {
                bestRank: Math.min(finalLimit, Math.max(13, Math.floor(finalLimit * 0.45) + ppr.rank)),
                sumRrf: weight,
                graphPprRank: ppr.rank,
              });
            }
          }
        }
      }
    }
    const rankedBeforeDiversity = [...mergedMap.entries()].sort(
      (a, b) => a[1].bestRank - b[1].bestRank || b[1].sumRrf - a[1].sumRrf,
    );
    const diversified = applySafeTailDiversity(rankedBeforeDiversity, ([tid, meta]) => {
      const row = memoryMetaByTurnId.get(tid);
      return {
      summary: row?.summary || '',
      presentEntities: row?.presentEntities || [],
      arcTag: row?.arcTag,
      commitments: row?.commitments,
      singleFloor: meta.singleFloor,
      score: meta.sumRrf,
      };
    }, { mode: 'rerank_soft' });
    const rankedPool = [
      ...diversified.slice(0, 12),
      ...diversified.slice(12).sort((a, b) => (b.adjustedScore ?? 0) - (a.adjustedScore ?? 0)),
    ].map((entry) => entry.item);
    const finalEntries = rankedPool.slice(0, finalLimit);

    // 温和同区保底：开启 regions 时保留最多 2 条有分同区记忆（替换末尾跨区条），绝不硬屏蔽跨区追忆
    if (preferredRegion && finalEntries.length >= 4 && rankedPool.length > finalLimit) {
      const selectedIds = new Set(finalEntries.map(([tid]) => tid));
      const sameRegInFinal = finalEntries.filter(
        ([tid]) => regionByTurnId.get(tid) === preferredRegion,
      ).length;
      if (sameRegInFinal < 2) {
        const extraSameReg = rankedPool
          .slice(finalLimit)
          .filter(
            ([tid, m]) =>
              !selectedIds.has(tid) &&
              m.sumRrf > 0 &&
              regionByTurnId.get(tid) === preferredRegion,
          )
          .slice(0, 2 - sameRegInFinal);
        let replaceIdx = finalEntries.length - 1;
        for (const candidate of extraSameReg) {
          while (
            replaceIdx >= 0 &&
            (regionByTurnId.get(finalEntries[replaceIdx][0]) === preferredRegion || finalEntries[replaceIdx][1].singleFloor)
          ) {
            replaceIdx -= 1;
          }
          if (replaceIdx >= 0) {
            finalEntries[replaceIdx] = candidate;
            replaceIdx -= 1;
          }
        }
      }
    }

    // 精确强命中最后保送，最多 6 条，且绝不挤掉已有强命中或同区保底槽。
    if (rankedPool.length > finalLimit) {
      const selectedIds = new Set(finalEntries.map(([tid]) => tid));
      const rescued = rankedPool.slice(finalLimit).filter(([tid, meta]) => meta.singleFloor && !selectedIds.has(tid)).slice(0, 6);
      for (const candidate of rescued) {
        let replaceIdx = finalEntries.length - 1;
        while (replaceIdx >= 0 && (
          finalEntries[replaceIdx][1].singleFloor || regionByTurnId.get(finalEntries[replaceIdx][0]) === preferredRegion
        )) replaceIdx -= 1;
        if (replaceIdx < 0) break;
        finalEntries[replaceIdx] = candidate;
        selectedIds.add(candidate[0]);
      }
    }

    const memByTurnId = new Map(
      this.getFloorMemoriesByTurnIds(finalEntries.map(([tid]) => tid)).map((m) => [m.turnId, m]),
    );
    const results: LineageRecallCandidate[] = [];
    for (const [tid, meta] of finalEntries) {
      const record = memByTurnId.get(tid);
      if (record) {
        results.push({
          record,
          rrfScore: Number(meta.sumRrf.toFixed(5)),
          rrfRank: results.length + 1,
          proseFtsRank: meta.bestProseFtsRank,
          conjunctiveRank: meta.bestConjunctiveRank,
          graphPprRank: meta.graphPprRank,
          singleFloor: meta.singleFloor,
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
    options?: LineageRecallOptions & { ftsPriorityText?: string },
  ): LineageRecallCandidate[] {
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
        preferredRegion: options?.preferredRegion,
        aliasGroups: options?.aliasGroups,
        entitySurfaceSpans: options?.entitySurfaceSpans,
        protagonistName: options?.protagonistName,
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
      .filter((r) => lineageIds.has(String(r.to_turn_id)))
      .map((r) => ({
        id: String(r.id),
        toTurnId: String(r.to_turn_id),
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
      toTurnId: String(r.to_turn_id),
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
    const title = String(patch.title || '').trim();
    const summaryText = String(patch.summaryText || '').trim();
    if (!title) throw new Error('L2_EMPTY_TITLE: 卷宗标题不能为空');
    if (!summaryText) throw new Error('L2_EMPTY_SUMMARY: 卷宗摘要不能为空');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const res = this.db
        .prepare('UPDATE memory_l2_volumes SET title = ?, summary_text = ? WHERE id = ?')
        .run(title, summaryText, volumeId);
      if (Number(res.changes || 0) === 0) {
        this.db.exec('ROLLBACK');
        return null;
      }
      this.bumpContentRevisionNoTx();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.getL2VolumeById(volumeId);
  }

  public appendL2Volume(
    vol: Omit<MemoryL2Volume, 'id' | 'createdAt'>,
    options?: { sourceTurnId?: string },
  ): MemoryL2Volume {
    const title = String(vol.title || '').trim();
    const summaryText = String(vol.summaryText || '').trim();
    if (!title) throw new Error('L2_EMPTY_TITLE: 卷宗标题不能为空');
    if (!summaryText) throw new Error('L2_EMPTY_SUMMARY: 卷宗摘要不能为空');
    const id = `vol_${crypto.randomBytes(5).toString('hex')}`;
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const toTurn = this.getTurn(vol.toTurnId);
      if (!toTurn || toTurn.turnIndex !== vol.toTurnIndex) {
        throw new Error(`L2_TURN_DELETED: ${vol.toTurnId}`);
      }
      if (options?.sourceTurnId && !this.getTurn(options.sourceTurnId)) {
        throw new Error(`L2_TURN_DELETED: source turn deleted (${options.sourceTurnId})`);
      }
      const overlap = this.db
        .prepare(
          'SELECT id FROM memory_l2_volumes WHERE NOT (to_turn_index < ? OR from_turn_index > ?) LIMIT 1',
        )
        .get(vol.fromTurnIndex, vol.toTurnIndex) as { id: string } | undefined;
      if (overlap) {
        throw new Error(`L2_VOLUME_OVERLAP: ${vol.fromTurnIndex}-${vol.toTurnIndex}`);
      }
      this.db
        .prepare(
          `INSERT INTO memory_l2_volumes (id, to_turn_id, volume_index, from_turn_index, to_turn_index, title, summary_text, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          vol.toTurnId,
          vol.volumeIndex,
          vol.fromTurnIndex,
          vol.toTurnIndex,
          title,
          summaryText,
          now,
        );
      this.bumpContentRevisionNoTx(now);
      this.assertForeignKeysCleanNoTx();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { ...vol, title, summaryText, id, createdAt: now };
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

  // ==================== v0.16 应用插件：状态投影 / 附件 / KV ====================

  /**
   * 插件时间线状态确定性投影：
   * 1) 沿 targetTurnId 的线性父血统严格按 turns.turn_index ASC, plugin_id ASC, seq ASC 重放；
   * 2) 后写 set 完全覆盖前写，remove 从中间态 Map 删除；
   * 3) 全部重放完毕后统一按 evalTurnIndex 筛除过期项（expiresAfterTurnIndex < evalTurnIndex），
   *    过期不复活此前被覆盖的旧值；
   * 4) 可选 enabledPluginIds：仅保留仍启用的插件的状态（禁用/删除插件不再注入）。
   */
  public projectPluginStatesAt(
    targetTurnId?: string,
    evalTurnIndex?: number,
    options?: { enabledPluginIds?: Set<string> | null },
  ): ProjectedPluginState[] {
    const targetId = targetTurnId || this.getMeta().headTurnId;
    const targetRow = this.db
      .prepare('SELECT turn_index FROM turns WHERE id = ?')
      .get(targetId) as { turn_index: number } | undefined;
    if (!targetRow) return [];
    const effectiveEvalIndex =
      typeof evalTurnIndex === 'number' && Number.isFinite(evalTurnIndex)
        ? Math.floor(evalTurnIndex)
        : Number(targetRow.turn_index);
    const rows = this.db
      .prepare(
        `WITH RECURSIVE chain(id, parent_id, turn_index, d) AS (
           SELECT id, parent_id, turn_index, 0 FROM turns WHERE id = ?
           UNION ALL
           SELECT t.id, t.parent_id, t.turn_index, chain.d + 1
           FROM turns t JOIN chain ON t.id = chain.parent_id
           WHERE chain.parent_id IS NOT NULL
         )
         SELECT p.id, p.turn_id, p.plugin_id, p.state_key, p.op, p.value_json,
                p.prompt_text, p.expires_after_turn_index, p.seq, p.created_at
         FROM plugin_turn_states p JOIN chain ON chain.id = p.turn_id
         ORDER BY chain.turn_index ASC, p.plugin_id ASC, p.seq ASC`,
      )
      .all(targetId) as Array<Record<string, unknown>>;

    const states = new Map<string, ProjectedPluginState>();
    for (const row of rows) {
      const pluginId = String(row.plugin_id);
      const stateKey = String(row.state_key);
      const key = `${pluginId}\u0000${stateKey}`;
      const op = String(row.op);
      if (op === 'remove') {
        states.delete(key);
        continue;
      }
      let value: unknown = undefined;
      if (row.value_json !== null && row.value_json !== undefined) {
        try {
          value = JSON.parse(String(row.value_json));
        } catch {
          value = undefined;
        }
      }
      const promptText =
        typeof row.prompt_text === 'string' && row.prompt_text.trim()
          ? row.prompt_text
          : undefined;
      states.set(key, {
        pluginId,
        stateKey,
        ...(value !== undefined ? { value } : {}),
        ...(promptText !== undefined ? { promptText } : {}),
        expiresAfterTurnIndex:
          row.expires_after_turn_index !== null && row.expires_after_turn_index !== undefined
            ? Number(row.expires_after_turn_index)
            : null,
        sourceTurnId: String(row.turn_id),
        seq: Number(row.seq),
      });
    }

    const enabled = options?.enabledPluginIds ?? null;
    const out: ProjectedPluginState[] = [];
    for (const state of states.values()) {
      if (
        state.expiresAfterTurnIndex !== null &&
        state.expiresAfterTurnIndex < effectiveEvalIndex
      ) {
        continue;
      }
      if (enabled && !enabled.has(state.pluginId)) continue;
      out.push(state);
    }
    out.sort((a, b) => {
      if (a.pluginId !== b.pluginId) return a.pluginId < b.pluginId ? -1 : 1;
      if (a.stateKey !== b.stateKey) return a.stateKey < b.stateKey ? -1 : 1;
      return a.seq - b.seq;
    });
    return out;
  }

  public getPluginTurnStateRecords(turnId: string): PluginTurnStateRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM plugin_turn_states WHERE turn_id = ?
         ORDER BY plugin_id ASC, seq ASC`,
      )
      .all(turnId) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      let value: unknown = undefined;
      if (r.value_json !== null && r.value_json !== undefined) {
        try {
          value = JSON.parse(String(r.value_json));
        } catch {
          value = undefined;
        }
      }
      return {
        id: String(r.id),
        turnId: String(r.turn_id),
        pluginId: String(r.plugin_id),
        stateKey: String(r.state_key),
        op: String(r.op) === 'remove' ? 'remove' : 'set',
        ...(value !== undefined ? { value } : {}),
        ...(typeof r.prompt_text === 'string' && r.prompt_text ? { promptText: r.prompt_text } : {}),
        expiresAfterTurnIndex:
          r.expires_after_turn_index !== null && r.expires_after_turn_index !== undefined
            ? Number(r.expires_after_turn_index)
            : null,
        seq: Number(r.seq),
        createdAt: Number(r.created_at),
      };
    });
  }

  /**
   * 回合间在 HEAD 回合追加插件状态操作（applyHeadStateOps / REST state-ops）。
   * 仅写 plugin_turn_states；bumpContentRevision 为 true 时递增 content_revision。
   */
  public appendPluginStateOpsAtTurn(params: {
    turnId: string;
    pluginId: string;
    ops: ActionPluginStateOpCore[];
    bumpContentRevision?: boolean;
  }): { insertedCount: number; contentRevision: number } {
    const now = Date.now();
    let insertedCount = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const turn = this.db
        .prepare('SELECT id FROM turns WHERE id = ?')
        .get(params.turnId) as { id: string } | undefined;
      if (!turn) throw new AttachmentWriteError('STALE_TARGET', `Turn not found: ${params.turnId}`);
      const maxRow = this.db
        .prepare(
          'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM plugin_turn_states WHERE turn_id = ? AND plugin_id = ?',
        )
        .get(params.turnId, params.pluginId) as { max_seq: number } | undefined;
      const startSeq = Number(maxRow?.max_seq ?? 0);
      const stmt = this.db.prepare(
        `INSERT INTO plugin_turn_states (
          id, turn_id, plugin_id, state_key, op, value_json, prompt_text,
          expires_after_turn_index, seq, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      let seq = startSeq;
      for (const raw of params.ops) {
        const op = raw.op === 'remove' ? 'remove' : 'set';
        const stateKey = String(raw.stateKey || '').trim().slice(0, 80);
        if (!stateKey) continue;
        seq += 1;
        const valueJson = op === 'set' ? JSON.stringify(raw.value ?? null) : null;
        const promptText =
          op === 'set' && typeof raw.promptText === 'string' && raw.promptText.trim()
            ? raw.promptText.trim().slice(0, 2000)
            : null;
        const expires =
          op === 'set' &&
          typeof raw.expiresAfterTurnIndex === 'number' &&
          Number.isInteger(raw.expiresAfterTurnIndex)
            ? raw.expiresAfterTurnIndex
            : null;
        stmt.run(
          `pts_${crypto.randomBytes(8).toString('hex')}`,
          params.turnId,
          params.pluginId,
          stateKey,
          op,
          valueJson,
          promptText,
          expires,
          seq,
          now,
        );
        insertedCount += 1;
      }
      if (params.bumpContentRevision && insertedCount > 0) {
        this.bumpContentRevisionNoTx(now);
      }
      this.assertForeignKeysCleanNoTx();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { insertedCount, contentRevision: this.getMeta().contentRevision };
  }

  private mapAttachmentRow(r: Record<string, unknown>): TurnAttachmentRecord {
    const invalidationPolicy: AttachmentInvalidationPolicy =
      String(r.invalidation_policy) === 'turn_bound' ? 'turn_bound' : 'prose_bound';
    const kindRaw = String(r.kind);
    const kind: AttachmentKind =
      kindRaw === 'image' ||
      kindRaw === 'audio' ||
      kindRaw === 'sandboxed_html' ||
      kindRaw === 'markdown' ||
      kindRaw === 'json'
        ? kindRaw
        : 'json';
    let jsonData: unknown = null;
    if (r.json_data !== null && r.json_data !== undefined) {
      try {
        jsonData = JSON.parse(String(r.json_data));
      } catch {
        jsonData = null;
      }
    }
    let meta: Record<string, unknown> | null = null;
    if (r.meta_json !== null && r.meta_json !== undefined) {
      try {
        const parsed = JSON.parse(String(r.meta_json));
        meta =
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null;
      } catch {
        meta = null;
      }
    }
    const turnProseVersion = Number(r.turn_prose_version);
    const currentProseVersion =
      r.current_prose_version !== undefined && r.current_prose_version !== null
        ? Number(r.current_prose_version)
        : turnProseVersion;
    return {
      id: String(r.id),
      turnId: String(r.turn_id),
      turnProseVersion,
      pluginId: String(r.plugin_id),
      slotKey: r.slot_key !== null && r.slot_key !== undefined ? String(r.slot_key) : null,
      kind,
      invalidationPolicy,
      title: r.title !== null && r.title !== undefined ? String(r.title) : null,
      mimeType: r.mime_type !== null && r.mime_type !== undefined ? String(r.mime_type) : null,
      textContent:
        r.text_content !== null && r.text_content !== undefined ? String(r.text_content) : null,
      jsonData,
      mediaFile: r.media_file !== null && r.media_file !== undefined ? String(r.media_file) : null,
      mediaBytes:
        r.media_bytes !== null && r.media_bytes !== undefined ? Number(r.media_bytes) : null,
      meta,
      createdAt: Number(r.created_at),
      stale: invalidationPolicy === 'prose_bound' && currentProseVersion !== turnProseVersion,
    };
  }

  public listTurnAttachments(filter?: {
    turnId?: string;
    pluginId?: string;
  }): TurnAttachmentRecord[] {
    const clauses: string[] = [];
    const args: Array<string> = [];
    if (filter?.turnId) {
      clauses.push('a.turn_id = ?');
      args.push(filter.turnId);
    }
    if (filter?.pluginId) {
      clauses.push('a.plugin_id = ?');
      args.push(filter.pluginId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT a.*, t.prose_version AS current_prose_version
         FROM turn_attachments a JOIN turns t ON t.id = a.turn_id
         ${where}
         ORDER BY a.created_at ASC, a.id ASC`,
      )
      .all(...args) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAttachmentRow(r));
  }

  public getTurnAttachment(attachmentId: string): TurnAttachmentRecord | null {
    const row = this.db
      .prepare(
        `SELECT a.*, t.prose_version AS current_prose_version
         FROM turn_attachments a JOIN turns t ON t.id = a.turn_id
         WHERE a.id = ?`,
      )
      .get(attachmentId) as Record<string, unknown> | undefined;
    return row ? this.mapAttachmentRow(row) : null;
  }

  public findAttachmentByMediaFile(mediaFile: string): TurnAttachmentRecord | null {
    const row = this.db
      .prepare(
        `SELECT a.*, t.prose_version AS current_prose_version
         FROM turn_attachments a JOIN turns t ON t.id = a.turn_id
         WHERE a.media_file = ? LIMIT 1`,
      )
      .get(mediaFile) as Record<string, unknown> | undefined;
    return row ? this.mapAttachmentRow(row) : null;
  }

  public listAllMediaFiles(): string[] {
    const rows = this.db
      .prepare(
        "SELECT DISTINCT media_file FROM turn_attachments WHERE media_file IS NOT NULL AND media_file != ''",
      )
      .all() as Array<{ media_file: string }>;
    return rows.map((r) => String(r.media_file));
  }

  /**
   * 事务 C 的存储层：仅递增 attachment_revision（绝不触碰 content/timeline revision）。
   * taskToken 四重校验位于 PluginManager / 路由编排层；本方法负责：
   * - 核验 turn 仍存在（否则 STALE_TARGET）
   * - prose_bound 且传入 expectedProseVersion 时核验 turn.prose_version（否则 STALE_PROSE_VERSION）
   * - slotKey 非空时原子替换同 (plugin_id, turn_id, slot_key) 旧行并返回其 media_file 供提交后删除。
   */
  public upsertTurnAttachment(params: {
    id?: string;
    turnId: string;
    pluginId: string;
    slotKey?: string | null;
    kind: AttachmentKind;
    invalidationPolicy?: AttachmentInvalidationPolicy;
    title?: string | null;
    mimeType?: string | null;
    textContent?: string | null;
    jsonData?: unknown;
    mediaFile?: string | null;
    mediaBytes?: number | null;
    meta?: Record<string, unknown> | null;
    expectedProseVersion?: number;
  }): {
    attachment: TurnAttachmentRecord;
    replacedMediaFile: string | null;
    replaced: boolean;
    attachmentRevision: number;
  } {
    const kind = params.kind;
    if (kind !== 'image' && kind !== 'audio' && kind !== 'sandboxed_html' && kind !== 'markdown' && kind !== 'json') {
      throw new AttachmentWriteError('INVALID_ATTACHMENT', `不支持的附件类型：${String(kind)}`);
    }
    const invalidationPolicy: AttachmentInvalidationPolicy =
      params.invalidationPolicy === 'turn_bound' ? 'turn_bound' : 'prose_bound';
    const slotKey =
      typeof params.slotKey === 'string' && params.slotKey.trim()
        ? params.slotKey.trim().slice(0, 80)
        : null;
    const attachmentId =
      params.id && /^[A-Za-z0-9_-]{4,96}$/.test(params.id)
        ? params.id
        : `att_${crypto.randomBytes(8).toString('hex')}`;
    const now = Date.now();
    let replacedMediaFile: string | null = null;
    let replaced = false;
    let attachmentRevision = 0;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const turnRow = this.db
        .prepare('SELECT id, prose_version FROM turns WHERE id = ?')
        .get(params.turnId) as { id: string; prose_version: number } | undefined;
      if (!turnRow) {
        throw new AttachmentWriteError('STALE_TARGET', `目标回合不存在: ${params.turnId}`);
      }
      const currentProseVersion = Number(turnRow.prose_version || 1);
      if (
        invalidationPolicy === 'prose_bound' &&
        params.expectedProseVersion !== undefined &&
        Number(params.expectedProseVersion) !== currentProseVersion
      ) {
        throw new AttachmentWriteError(
          'STALE_PROSE_VERSION',
          `目标回合正文已变更（期望 proseVersion=${params.expectedProseVersion}，当前=${currentProseVersion}）`,
        );
      }

      if (slotKey !== null) {
        const existing = this.db
          .prepare(
            `SELECT id, media_file FROM turn_attachments
             WHERE plugin_id = ? AND turn_id = ? AND slot_key = ?`,
          )
          .get(params.pluginId, params.turnId, slotKey) as
          | { id: string; media_file: string | null }
          | undefined;
        if (existing) {
          replaced = true;
          replacedMediaFile = existing.media_file ? String(existing.media_file) : null;
          this.db.prepare('DELETE FROM turn_attachments WHERE id = ?').run(existing.id);
        }
      }

      const title =
        typeof params.title === 'string' && params.title.trim()
          ? params.title.trim().slice(0, 120)
          : null;
      const mimeType =
        typeof params.mimeType === 'string' && params.mimeType.trim()
          ? params.mimeType.trim().slice(0, 120)
          : null;
      let textContent: string | null = null;
      if (typeof params.textContent === 'string') {
        if (params.textContent.length > 200_000) {
          throw new AttachmentWriteError('INVALID_ATTACHMENT', 'textContent 超过 200000 字符上限');
        }
        textContent = params.textContent;
      }
      let jsonDataText: string | null = null;
      if (params.jsonData !== undefined) {
        jsonDataText = JSON.stringify(params.jsonData);
      }
      const metaJson = params.meta !== undefined && params.meta !== null ? JSON.stringify(params.meta) : null;
      const mediaFile =
        typeof params.mediaFile === 'string' && params.mediaFile.trim()
          ? params.mediaFile.trim()
          : null;
      const mediaBytes =
        typeof params.mediaBytes === 'number' && Number.isFinite(params.mediaBytes)
          ? Math.max(0, Math.round(params.mediaBytes))
          : null;

      this.db
        .prepare(
          `INSERT INTO turn_attachments (
            id, turn_id, turn_prose_version, plugin_id, slot_key, kind, invalidation_policy,
            title, mime_type, text_content, json_data, media_file, media_bytes, meta_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          attachmentId,
          params.turnId,
          currentProseVersion,
          params.pluginId,
          slotKey,
          kind,
          invalidationPolicy,
          title,
          mimeType,
          textContent,
          jsonDataText,
          mediaFile,
          mediaBytes,
          metaJson,
          now,
        );

      this.db
        .prepare('UPDATE save_meta SET attachment_revision = attachment_revision + 1')
        .run();
      attachmentRevision = this.getMeta().attachmentRevision;

      this.assertForeignKeysCleanNoTx();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return {
      attachment: this.getTurnAttachment(attachmentId)!,
      replacedMediaFile,
      replaced,
      attachmentRevision,
    };
  }

  public deleteTurnAttachment(attachmentId: string): {
    deleted: boolean;
    mediaFile: string | null;
    attachmentRevision: number;
    attachment?: TurnAttachmentRecord;
  } {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.getTurnAttachment(attachmentId);
      if (!existing) {
        this.db.exec('COMMIT');
        return {
          deleted: false,
          mediaFile: null,
          attachmentRevision: this.getMeta().attachmentRevision,
        };
      }
      this.db.prepare('DELETE FROM turn_attachments WHERE id = ?').run(attachmentId);
      this.db
        .prepare('UPDATE save_meta SET attachment_revision = attachment_revision + 1')
        .run();
      void now;
      this.db.exec('COMMIT');
      return {
        deleted: true,
        mediaFile: existing.mediaFile,
        attachmentRevision: this.getMeta().attachmentRevision,
        attachment: existing,
      };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ==================== 插件存档级 KV（非剧情配置） ====================

  public getPluginKv(pluginId: string): Record<string, unknown> {
    const rows = this.db
      .prepare('SELECT kv_key, value_json FROM plugin_save_kv WHERE plugin_id = ? ORDER BY kv_key ASC')
      .all(pluginId) as Array<{ kv_key: string; value_json: string }>;
    const out: Record<string, unknown> = {};
    for (const row of rows) {
      let value: unknown;
      try {
        value = JSON.parse(row.value_json);
      } catch {
        value = null;
      }
      // 使用 defineProperty 避免 __proto__ 等特殊键触发原型 setter 导致键丢失或原型污染
      Object.defineProperty(out, row.kv_key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }

  public setPluginKv(pluginId: string, key: string, value: unknown): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO plugin_save_kv (plugin_id, kv_key, value_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(plugin_id, kv_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(pluginId, key, JSON.stringify(value ?? null), now);
  }

  public deletePluginKv(pluginId: string, key: string): boolean {
    const res = this.db
      .prepare('DELETE FROM plugin_save_kv WHERE plugin_id = ? AND kv_key = ?')
      .run(pluginId, key);
    return Number(res.changes || 0) > 0;
  }

  public close(): void {
    this.db.close();
  }
}
