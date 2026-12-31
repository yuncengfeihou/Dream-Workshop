import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { toChineseBigrams } from '../../shared/calendar.js';
import { hasAnyCondition } from '../../shared/world-capabilities.js';
import type {
  ActivationPolicy,
  CanonArcHint,
  CustomMeterDef,
  DirectoryVisibility,
  EntityTriggers,
  LiveWorldState,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
  WorldPackScenario,
} from '../../shared/types.js';
import { runSchemaInitWithVersionGuard, WORLDPACK_APPLICATION_ID, WORLDPACK_SCHEMA_VERSION } from './schema-version.js';
import { alignInitialStateRename } from '../engine/opening-state.js';
import { isVisibleInScenario } from '../../shared/opening-state.js';
import { interpolateProtagonistPlaceholders, isProtagonistPlaceholder } from '../../shared/protagonist-placeholders.js';

function safeParseJsonArray<T = string>(raw: unknown): T[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function deriveShortHook(card: string, comment: string): string {
  const cleanCard = (card || '').replace(/\s+/g, ' ').trim();
  if (!cleanCard) return comment.slice(0, 24);
  // 优先提取括号内核心标签或前半句，控制在 ~26 字内供 L2 目录单行展示
  const paren = cleanCard.match(/[（(]([^）)]+)[）)]/);
  const base = paren ? paren[1] : cleanCard;
  const firstClause = base.split(/[；。]/)[0].trim();
  return firstClause.length > 28 ? `${firstClause.slice(0, 27)}…` : firstClause;
}

function defaultDirectoryVisibility(category: WorldPackEntity['category']): DirectoryVisibility {
  if (category === 'secret' || category === 'culture') return 'hidden';
  return 'auto';
}

function parseTriggersSafe(raw: unknown): EntityTriggers | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  try {
    const parsed = JSON.parse(raw) as EntityTriggers;
    if (!parsed || typeof parsed !== 'object') return undefined;
    return hasAnyCondition(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function cleanNullableRecord(
  base: Record<string, unknown> | undefined,
  patch: Record<string, unknown> | undefined,
): Record<string, string> | undefined {
  if (patch === undefined) return base as Record<string, string> | undefined;
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...(base || {}), ...patch })) {
    if (v === '' || v === null || v === undefined) continue;
    const s = String(v).trim();
    if (s) next[k] = s;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

const ALLOWED_HIDDEN_SECTIONS = ['overview', 'characters', 'memory', 'canon'] as const;

function normalizeHiddenSections(raw: unknown): Array<(typeof ALLOWED_HIDDEN_SECTIONS)[number]> {
  if (!Array.isArray(raw)) return [];
  const out: Array<(typeof ALLOWED_HIDDEN_SECTIONS)[number]> = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    if (!(ALLOWED_HIDDEN_SECTIONS as readonly string[]).includes(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item as (typeof ALLOWED_HIDDEN_SECTIONS)[number]);
  }
  return out;
}

function normalizeScenarioIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function normalizeScenarioDescription(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

function expandRelationPlaceholders(rel: WorldPackRelation, protagonistName: string): WorldPackRelation {
  const name = protagonistName.trim();
  if (!name) return rel;
  return {
    ...rel,
    fromName: isProtagonistPlaceholder(rel.fromName) ? name : rel.fromName,
    toName: isProtagonistPlaceholder(rel.toName) ? name : rel.toName,
    description: interpolateProtagonistPlaceholders(rel.description, name),
  };
}

function normalizeMeterTurnLimits(defs: CustomMeterDef[]): CustomMeterDef[] {
  return defs.map((def) => {
    const raw = def as unknown as Record<string, unknown>;
    const next = { ...def };
    for (const key of ['maxIncreasePerTurn', 'maxDecreasePerTurn'] as const) {
      const value = raw[key];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) next[key] = value;
      else delete next[key];
    }
    return next;
  });
}

/**
 * 统一合并 WorldPackMeta 局部补丁（供 WorldPackStore.updateMeta 与 /lint、/simulate 预检共用，消除落盘与 preLint 分裂）
 */
export function mergeWorldPackMetaPatch(
  cur: WorldPackMeta,
  patch?: Partial<WorldPackMeta>,
): WorldPackMeta {
  if (!patch) return cur;
  const sanitizedTags =
    patch.tags !== undefined
      ? Array.from(
          new Set(
            (Array.isArray(patch.tags) ? patch.tags : [])
              .map((t) => (typeof t === 'string' ? t.trim().slice(0, 20) : ''))
              .filter(Boolean),
          ),
        ).slice(0, 20)
      : cur.tags;

  let nextUiConfig = cur.uiConfig;
  const rawUiPatch = patch.uiConfig as Record<string, unknown> | null | undefined;
  if (patch.uiConfig === null) {
    nextUiConfig = undefined;
  } else if (patch.uiConfig !== undefined) {
    const mergedUi: NonNullable<WorldPackMeta['uiConfig']> = {
      ...(cur.uiConfig || {}),
      ...patch.uiConfig,
    };

    for (const mediaKey of ['coverAsset', 'ambientAsset'] as const) {
      if (rawUiPatch && mediaKey in rawUiPatch) {
        const rawValue = rawUiPatch[mediaKey];
        const cleanValue = typeof rawValue === 'string' ? rawValue.trim() : '';
        if (cleanValue) mergedUi[mediaKey] = cleanValue;
        else delete mergedUi[mediaKey];
      }
    }

    const nextPalette = cleanNullableRecord(
      cur.uiConfig?.paletteOverrides as Record<string, unknown> | undefined,
      patch.uiConfig.paletteOverrides as Record<string, unknown> | undefined,
    );
    if (nextPalette) mergedUi.paletteOverrides = nextPalette;
    else delete mergedUi.paletteOverrides;

    if (patch.uiConfig.sidebarLayout !== undefined) {
      const hiddenSections = normalizeHiddenSections(patch.uiConfig.sidebarLayout?.hiddenSections);
      if (hiddenSections.length > 0) mergedUi.sidebarLayout = { hiddenSections };
      else delete mergedUi.sidebarLayout;
    }
    if (rawUiPatch && 'regionAssets' in rawUiPatch) {
      const rawAssets = rawUiPatch.regionAssets;
      const cleanedAssets: Record<string, string> = {};
      if (rawAssets && typeof rawAssets === 'object' && !Array.isArray(rawAssets)) {
        for (const [rawKey, rawValue] of Object.entries(rawAssets as Record<string, unknown>)) {
          const key = String(rawKey).trim();
          const value = typeof rawValue === 'string' ? rawValue.trim() : '';
          if (!key || !value) continue;
          cleanedAssets[key] = value;
        }
      }
      if (Object.keys(cleanedAssets).length > 0) mergedUi.regionAssets = cleanedAssets;
      else delete mergedUi.regionAssets;
    }
    nextUiConfig = mergedUi;
  }

  let nextCalendarConfig = cur.calendarConfig;
  if (patch.calendarConfig) {
    const rawCalPatch = patch.calendarConfig as unknown as Record<string, unknown>;
    const mergedCal: Record<string, unknown> = {
      ...(cur.calendarConfig || {}),
      ...rawCalPatch,
    };
    if ('fallbackRuleText' in rawCalPatch) {
      const rawFallback = rawCalPatch.fallbackRuleText;
      const cleanFallback =
        rawFallback === null || rawFallback === undefined ? '' : String(rawFallback).trim();
      if (cleanFallback) mergedCal.fallbackRuleText = cleanFallback;
      else delete mergedCal.fallbackRuleText;
    }
    if ('childTracker' in rawCalPatch) {
      const rawChild = rawCalPatch.childTracker as { characterName?: unknown; label?: unknown } | null | undefined;
      const charName = rawChild && typeof rawChild === 'object' ? String(rawChild.characterName ?? '').trim() : '';
      if (!rawChild || !charName) {
        delete mergedCal.childTracker;
      } else {
        mergedCal.childTracker = {
          characterName: charName,
          label: String(rawChild.label ?? '').trim() || '子嗣',
        };
      }
    }
    if ('protagonistAppearance' in rawCalPatch) {
      const rawApp = rawCalPatch.protagonistAppearance as { minAge?: unknown; note?: unknown } | null | undefined;
      const note = rawApp && typeof rawApp === 'object' ? String(rawApp.note ?? '').trim() : '';
      const minAge = rawApp && typeof rawApp === 'object' ? Number(rawApp.minAge) : 0;
      if (!rawApp || (!note && !(Number.isFinite(minAge) && minAge > 0))) {
        delete mergedCal.protagonistAppearance;
      } else {
        mergedCal.protagonistAppearance = {
          minAge: Number.isFinite(minAge) ? Math.max(0, minAge) : 0,
          note,
        };
      }
    }
    nextCalendarConfig = mergedCal as unknown as WorldPackMeta['calendarConfig'];
  }

  let nextNarrativeGuidance = cur.narrativeGuidance;
  if (patch.narrativeGuidance) {
    const rawGuidancePatch = patch.narrativeGuidance as unknown as Record<string, unknown>;
    const mergedGuidance: Record<string, unknown> = {
      ...(cur.narrativeGuidance || {}),
      ...rawGuidancePatch,
    };
    delete mergedGuidance.narrativeCadence;
    delete mergedGuidance.antiComplianceDefault;
    delete mergedGuidance.safetyNailsDefault;
    delete mergedGuidance.optionDimensions;
    for (const key of [
      'chroniclerExtraRules',
      'oocPlaceholder',
      'actionPlaceholder',
      'manualInstructionPlaceholder',
      'systemNoteLabel',
    ] as const) {
      if (key in rawGuidancePatch) {
        const rawVal = rawGuidancePatch[key];
        const cleanVal = rawVal === null || rawVal === undefined ? '' : String(rawVal).trim();
        if (cleanVal) mergedGuidance[key] = cleanVal;
        else delete mergedGuidance[key];
      }
    }
    nextNarrativeGuidance = mergedGuidance as unknown as WorldPackMeta['narrativeGuidance'];
  }

  const descriptionRaw = 'description' in patch
    ? (patch as { description?: string | null }).description
    : undefined;
  const cleanedDescription =
    descriptionRaw === null || descriptionRaw === undefined
      ? ''
      : String(descriptionRaw).trim().slice(0, 2000);

  const nextProtagonistMode =
    patch.protagonistMode === 'fixed' || patch.protagonistMode === 'customizable'
      ? patch.protagonistMode
      : cur.protagonistMode;

  const merged: WorldPackMeta = {
    ...cur,
    ...patch,
    id: cur.id,
    createdAt: cur.createdAt ?? patch.createdAt,
    tags: sanitizedTags,
    schemaVersion: WORLDPACK_SCHEMA_VERSION,
    protagonistMode: nextProtagonistMode,
    capabilities:
      patch.capabilities !== undefined
        ? {
            ...(cur.capabilities || {}),
            ...patch.capabilities,
            worldEntities:
              patch.capabilities.worldEntities !== undefined
                ? {
                    enabled: patch.capabilities.worldEntities.enabled,
                    kinds: Array.isArray(patch.capabilities.worldEntities.kinds)
                      ? [...patch.capabilities.worldEntities.kinds]
                      : [...(cur.capabilities?.worldEntities?.kinds || [])],
                  }
                : cur.capabilities?.worldEntities,
            entityMetrics:
              patch.capabilities.entityMetrics !== undefined
                ? {
                    ...(cur.capabilities?.entityMetrics || {}),
                    ...patch.capabilities.entityMetrics,
                  }
                : cur.capabilities?.entityMetrics,
          }
        : cur.capabilities,
    calendarConfig: nextCalendarConfig,
    narrativeGuidance: nextNarrativeGuidance,
    uiConfig: nextUiConfig,
    meters: patch.meters !== undefined ? normalizeMeterTurnLimits(patch.meters) : cur.meters,
    characterMetrics:
      patch.characterMetrics !== undefined
        ? normalizeMeterTurnLimits(patch.characterMetrics)
        : cur.characterMetrics,
    factionMetrics:
      patch.factionMetrics !== undefined
        ? normalizeMeterTurnLimits(patch.factionMetrics)
        : cur.factionMetrics,
    storyDirectives:
      patch.storyDirectives !== undefined
        ? patch.storyDirectives.map((d) => {
            const nextIds = normalizeScenarioIds(d.scenarioIds);
            const rest = { ...d };
            if (nextIds.length > 0) rest.scenarioIds = nextIds;
            else delete rest.scenarioIds;
            return rest;
          })
        : cur.storyDirectives,
  };
  if ('description' in patch) {
    if (cleanedDescription) merged.description = cleanedDescription;
    else delete merged.description;
  }
  if ('defaultProtagonistProfile' in patch) {
    const rawProfile = (patch as { defaultProtagonistProfile?: unknown }).defaultProtagonistProfile;
    const cleanProfile =
      rawProfile === null || rawProfile === undefined ? '' : String(rawProfile).trim().slice(0, 8000);
    if (cleanProfile) merged.defaultProtagonistProfile = cleanProfile;
    else delete merged.defaultProtagonistProfile;
  }
  if (nextUiConfig === undefined) {
    delete merged.uiConfig;
  }
  const legacyCarrier = merged as unknown as Record<string, unknown>;
  delete legacyCarrier.subtitle;
  delete legacyCarrier.genre;
  delete legacyCarrier.headerFormatHint;
  delete legacyCarrier.defaultPresetId;

  if (patch.regions !== undefined && merged.uiConfig?.regionAssets) {
    const allowedRegionNames = new Set(
      (merged.regions || []).map((region) => (region.name || '').trim()).filter(Boolean),
    );
    const cleanedAssets: Record<string, string> = {};
    for (const [key, value] of Object.entries(merged.uiConfig.regionAssets)) {
      const cleanKey = key.trim();
      const cleanValue = typeof value === 'string' ? value.trim() : '';
      if (!cleanKey || !cleanValue || !allowedRegionNames.has(cleanKey)) continue;
      cleanedAssets[cleanKey] = cleanValue;
    }
    const nextUiConfig = { ...merged.uiConfig };
    if (Object.keys(cleanedAssets).length > 0) nextUiConfig.regionAssets = cleanedAssets;
    else delete nextUiConfig.regionAssets;
    merged.uiConfig = nextUiConfig;
  }

  return merged;
}

export class WorldPackStore {
  private db: DatabaseSync;
  public readonly filePath: string;
  private entitiesVersion = 0;
  private entitiesCache: { version: number; all: WorldPackEntity[] } | null = null;

  constructor(filePath: string) {
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.db = new DatabaseSync(filePath);
    try {
      runSchemaInitWithVersionGuard(
        this.db,
        {
          label: 'WorldPack',
          filePath,
          applicationId: WORLDPACK_APPLICATION_ID,
          expected: WORLDPACK_SCHEMA_VERSION,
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

  private invalidateEntitiesCache(): void {
    this.entitiesVersion += 1;
    this.entitiesCache = null;
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kv_store (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scenarios (
        id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        initial_state_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS openings (
        id TEXT PRIMARY KEY,
        scenario_id TEXT NOT NULL REFERENCES scenarios(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        content TEXT NOT NULL,
        initial_location TEXT,
        initial_weather TEXT
      );

      CREATE TABLE IF NOT EXISTS entities (
        id TEXT PRIMARY KEY,
        comment TEXT NOT NULL,
        category TEXT NOT NULL,
        scenario_ids_json TEXT NOT NULL DEFAULT '[]',
        entity_scope TEXT NOT NULL,
        min_phase INTEGER NOT NULL DEFAULT 1,
        max_phase INTEGER,
        mvu_names_json TEXT NOT NULL,
        aliases_json TEXT NOT NULL,
        keywords_json TEXT NOT NULL,
        card TEXT NOT NULL,
        content TEXT NOT NULL,
        canon_arc_hints_json TEXT NOT NULL DEFAULT '[]',
        activation_policy TEXT NOT NULL DEFAULT 'semantic',
        directory_visibility TEXT NOT NULL DEFAULT 'auto',
        short_hook TEXT NOT NULL DEFAULT '',
        region TEXT,
        attached_locations_json TEXT NOT NULL DEFAULT '[]',
        triggers_json TEXT NOT NULL DEFAULT '{}',
        priority INTEGER NOT NULL DEFAULT 100,
        physiology_anchor TEXT
      );

      CREATE TABLE IF NOT EXISTS entity_relations (
        id TEXT PRIMARY KEY,
        from_name TEXT NOT NULL,
        to_name TEXT NOT NULL,
        relation_type TEXT NOT NULL,
        description TEXT NOT NULL,
        min_phase INTEGER NOT NULL DEFAULT 1,
        auto_pull INTEGER NOT NULL DEFAULT 0,
        scenario_ids_json TEXT NOT NULL DEFAULT '[]'
      );

      CREATE INDEX IF NOT EXISTS idx_relations_from ON entity_relations(from_name);
      CREATE INDEX IF NOT EXISTS idx_relations_to ON entity_relations(to_name);

      CREATE VIRTUAL TABLE IF NOT EXISTS entities_fts USING fts5(
        entity_id UNINDEXED,
        bigrams
      );
    `);

  }

  public writeBundle(bundle: {
    meta: WorldPackMeta;
    scenarios: WorldPackScenario[];
    openings: WorldPackOpening[];
    entities: WorldPackEntity[];
    relations?: WorldPackRelation[];
  }): void {
    if (bundle.meta.schemaVersion !== WORLDPACK_SCHEMA_VERSION) throw new Error('WorldPack meta.schemaVersion 不匹配');
    this.db.exec('BEGIN');
    try {
      const upsertKv = this.db.prepare(
        'INSERT INTO kv_store (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
      );
      upsertKv.run('meta', JSON.stringify(bundle.meta));

      this.db.exec(
        'DELETE FROM openings; DELETE FROM entities; DELETE FROM entities_fts; DELETE FROM entity_relations; DELETE FROM scenarios;',
      );

      const insScenario = this.db.prepare(
        'INSERT INTO scenarios (id, seq, title, description, initial_state_json) VALUES (?, ?, ?, ?, ?)',
      );
      bundle.scenarios.forEach((sc, i) => {
        insScenario.run(
          sc.id,
          i,
          sc.title,
          normalizeScenarioDescription(sc.description),
          JSON.stringify(sc.initialState),
        );
      });

      const insOpening = this.db.prepare(
        'INSERT INTO openings (id, scenario_id, seq, title, description, content, initial_location, initial_weather) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      bundle.openings.forEach((o, i) => {
        insOpening.run(
          o.id,
          o.scenarioId,
          i,
          o.title,
          o.description,
          o.content,
          o.initialLocation?.trim() || null,
          o.initialWeather?.trim() || null,
        );
      });

      const insEntity = this.db.prepare(`
        INSERT INTO entities (
          id, comment, category, scenario_ids_json, entity_scope, min_phase, max_phase,
          mvu_names_json, aliases_json, keywords_json, card, content,
          canon_arc_hints_json, activation_policy, directory_visibility,
          short_hook, region, attached_locations_json, triggers_json,
          priority, physiology_anchor
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insFts = this.db.prepare('INSERT INTO entities_fts (entity_id, bigrams) VALUES (?, ?)');

      for (const e of bundle.entities) {
        const activationPolicy: ActivationPolicy = e.activationPolicy ?? 'semantic';
        const directoryVisibility: DirectoryVisibility =
          e.directoryVisibility ?? defaultDirectoryVisibility(e.category);
        const shortHook = (e.shortHook || deriveShortHook(e.card, e.comment)).trim();
        const attachedLocations = Array.isArray(e.attachedLocations) ? e.attachedLocations.filter(Boolean) : [];
        const triggersJson = e.triggers ? JSON.stringify(e.triggers) : '{}';

        insEntity.run(
          e.id,
          e.comment,
          e.category,
          JSON.stringify(normalizeScenarioIds(e.scenarioIds)),
          e.entityScope,
          e.minPhase,
          e.maxPhase ?? null,
          JSON.stringify(e.mvuNames),
          JSON.stringify(e.aliases),
          JSON.stringify(e.keywords),
          e.card,
          e.content,
          JSON.stringify(e.canonArcHints || []),
          activationPolicy,
          directoryVisibility,
          shortHook,
          e.region?.trim() || null,
          JSON.stringify(attachedLocations),
          triggersJson,
          e.priority,
          e.physiologyAnchor?.trim() || null,
        );
        const searchSurface = [
          e.comment,
          ...(e.category === 'character' ? e.mvuNames : []),
          ...e.aliases,
          ...e.keywords,
          e.region || '',
          ...attachedLocations,
          shortHook,
          e.card,
          e.content.slice(0, 600),
        ].join(' ');
        insFts.run(e.id, toChineseBigrams(searchSurface));
      }

      const insRel = this.db.prepare(`
        INSERT INTO entity_relations (id, from_name, to_name, relation_type, description, min_phase, auto_pull, scenario_ids_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const rel of bundle.relations || []) {
        insRel.run(
          rel.id,
          rel.fromName,
          rel.toName,
          rel.relationType,
          rel.description,
          rel.minPhase,
          rel.autoPull ? 1 : 0,
          JSON.stringify(normalizeScenarioIds(rel.scenarioIds)),
        );
      }

      this.db.exec('COMMIT');
      this.invalidateEntitiesCache();
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public getMeta(): WorldPackMeta {
    const row = this.db.prepare('SELECT value_json FROM kv_store WHERE key = ?').get('meta') as
      | { value_json: string }
      | undefined;
    if (!row) throw new Error(`WorldPack missing meta: ${this.filePath}`);
    const meta = JSON.parse(row.value_json) as WorldPackMeta;
    if (meta.schemaVersion !== WORLDPACK_SCHEMA_VERSION) throw new Error('WorldPack meta.schemaVersion 不匹配');
    return meta;
  }

  public updateMeta(patch: Partial<WorldPackMeta>): WorldPackMeta {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const cur = this.getMeta();
      const merged = mergeWorldPackMetaPatch(cur, patch);
      const scenarios = this.listScenarios();
      const changedScenarios = scenarios
        .map((scenario) => ({
          id: scenario.id,
          initialState: alignInitialStateRename({
            previousInitialState: scenario.initialState,
            previousMeta: cur,
            initialState: scenario.initialState,
            meta: merged,
          }),
        }))
        .filter((item, index) => JSON.stringify(item.initialState) !== JSON.stringify(scenarios[index].initialState));
      this.db
        .prepare(
          'INSERT INTO kv_store (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
        )
        .run('meta', JSON.stringify(merged));

      const updateScenarioState = this.db.prepare(
        'UPDATE scenarios SET initial_state_json = ? WHERE id = ?',
      );
      for (const item of changedScenarios) {
        updateScenarioState.run(JSON.stringify(item.initialState), item.id);
      }

      this.db.exec('COMMIT');
      return merged;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** 单事务同时更新场景与可选 meta 补丁（如主角改名同步对齐全部兄弟场景） */
  public updateScenarioWithMeta(params: {
    scenario: WorldPackScenario;
    metaPatch?: Partial<WorldPackMeta>;
  }): { scenario: WorldPackScenario; meta: WorldPackMeta } {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const curMeta = this.getMeta();
      let nextMeta = curMeta;
      if (params.metaPatch) {
        nextMeta = mergeWorldPackMetaPatch(curMeta, params.metaPatch);
        const scenarios = this.listScenarios();
        const updateScenarioState = this.db.prepare(
          'UPDATE scenarios SET initial_state_json = ? WHERE id = ?',
        );
        for (const sc of scenarios) {
          if (sc.id === params.scenario.id) continue;
          const aligned = alignInitialStateRename({
            previousInitialState: sc.initialState,
            previousMeta: curMeta,
            initialState: sc.initialState,
            meta: nextMeta,
          });
          if (JSON.stringify(aligned) !== JSON.stringify(sc.initialState)) {
            updateScenarioState.run(JSON.stringify(aligned), sc.id);
          }
        }
        this.db
          .prepare(
            'INSERT INTO kv_store (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
          )
          .run('meta', JSON.stringify(nextMeta));
      }
      this.upsertScenario(params.scenario);
      this.db.exec('COMMIT');
      return {
        scenario: this.getScenario(params.scenario.id)!,
        meta: this.getMeta(),
      };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** 仅用于 import 后重写整份 meta（允许变更 id，不合并） */
  public replaceMeta(meta: WorldPackMeta): WorldPackMeta {
    this.db
      .prepare(
        'INSERT INTO kv_store (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
      )
      .run('meta', JSON.stringify(meta));
    return meta;
  }

  public listScenarios(): WorldPackScenario[] {
    const rows = this.db
      .prepare('SELECT id, title, description, initial_state_json FROM scenarios ORDER BY seq ASC, id ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const description = normalizeScenarioDescription(r.description);
      return {
        id: String(r.id),
        title: String(r.title),
        ...(description ? { description } : {}),
        initialState: JSON.parse(String(r.initial_state_json)) as LiveWorldState,
      };
    });
  }

  public getScenario(id: string): WorldPackScenario | null {
    return this.listScenarios().find((sc) => sc.id === id) || null;
  }

  /** 便捷读取：不传 scenarioId 时返回首个场景的初始状态 */
  public getInitialState(scenarioId?: string): LiveWorldState {
    const scenarios = this.listScenarios();
    const scenario = scenarioId ? scenarios.find((sc) => sc.id === scenarioId) : scenarios[0];
    if (!scenario) throw new Error(`WorldPack missing scenario initialState: ${this.filePath}`);
    return scenario.initialState;
  }

  public upsertScenario(scenario: WorldPackScenario): WorldPackScenario {
    const existing = this.db.prepare('SELECT seq FROM scenarios WHERE id = ?').get(scenario.id) as
      | { seq: number }
      | undefined;
    let seq = existing?.seq;
    if (seq === undefined) {
      const maxRow = this.db.prepare('SELECT COALESCE(MAX(seq), -1) as m FROM scenarios').get() as { m: number };
      seq = Number(maxRow?.m ?? -1) + 1;
    }
    this.db
      .prepare(
        `INSERT INTO scenarios (id, seq, title, description, initial_state_json)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           description = excluded.description,
           initial_state_json = excluded.initial_state_json`,
      )
      .run(
        scenario.id,
        seq,
        scenario.title,
        normalizeScenarioDescription(scenario.description),
        JSON.stringify(scenario.initialState),
      );
    return this.getScenario(scenario.id)!;
  }

  /** 原子创建场景并绑定首条开场白（纯 INSERT，禁止 ID 冲突劫持已有场景/开场白） */
  public createScenarioWithOpening(
    scenario: WorldPackScenario,
    opening: WorldPackOpening,
  ): { scenario: WorldPackScenario; opening: WorldPackOpening } {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const maxScRow = this.db.prepare('SELECT COALESCE(MAX(seq), -1) as m FROM scenarios').get() as { m: number };
      const scSeq = Number(maxScRow?.m ?? -1) + 1;
      this.db
        .prepare(
          'INSERT INTO scenarios (id, seq, title, description, initial_state_json) VALUES (?, ?, ?, ?, ?)',
        )
        .run(
          scenario.id,
          scSeq,
          scenario.title,
          normalizeScenarioDescription(scenario.description),
          JSON.stringify(scenario.initialState),
        );
      const maxOpRow = this.db.prepare('SELECT COALESCE(MAX(seq), -1) as m FROM openings').get() as { m: number };
      const opSeq = Number(maxOpRow?.m ?? -1) + 1;
      this.db
        .prepare(
          'INSERT INTO openings (id, scenario_id, seq, title, description, content, initial_location, initial_weather) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          opening.id,
          scenario.id,
          opSeq,
          opening.title,
          opening.description,
          opening.content,
          opening.initialLocation?.trim() || null,
          opening.initialWeather?.trim() || null,
        );
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { scenario: this.getScenario(scenario.id)!, opening: this.listOpenings().find((o) => o.id === opening.id)! };
  }

  /** 原子复制场景（事务内读取源开场白、纯 INSERT 防止劫持、拒绝空开场白） */
  public cloneScenario(params: {
    sourceId: string;
    scenario: WorldPackScenario;
    copyOpenings: boolean;
    firstOpening?: WorldPackOpening;
  }): { scenario: WorldPackScenario; openings: WorldPackOpening[] } {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const sourceOpenings = this.listOpenings().filter((o) => o.scenarioId === params.sourceId);
      const nextOpenings: WorldPackOpening[] = params.copyOpenings
        ? sourceOpenings.map((o) => ({
            ...structuredClone(o),
            id: `op_${crypto.randomBytes(6).toString('hex')}`,
            scenarioId: params.scenario.id,
          }))
        : params.firstOpening
          ? [{ ...params.firstOpening, scenarioId: params.scenario.id }]
          : [];
      if (nextOpenings.length === 0) {
        throw new Error('复制场景必须包含至少一条开场白');
      }
      const maxScRow = this.db.prepare('SELECT COALESCE(MAX(seq), -1) as m FROM scenarios').get() as { m: number };
      const scSeq = Number(maxScRow?.m ?? -1) + 1;
      this.db
        .prepare(
          'INSERT INTO scenarios (id, seq, title, description, initial_state_json) VALUES (?, ?, ?, ?, ?)',
        )
        .run(
          params.scenario.id,
          scSeq,
          params.scenario.title,
          normalizeScenarioDescription(params.scenario.description),
          JSON.stringify(params.scenario.initialState),
        );
      const maxOpRow = this.db.prepare('SELECT COALESCE(MAX(seq), -1) as m FROM openings').get() as { m: number };
      let opSeq = Number(maxOpRow?.m ?? -1) + 1;
      const insOpening = this.db.prepare(
        'INSERT INTO openings (id, scenario_id, seq, title, description, content, initial_location, initial_weather) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const op of nextOpenings) {
        insOpening.run(
          op.id,
          params.scenario.id,
          opSeq,
          op.title,
          op.description,
          op.content,
          op.initialLocation?.trim() || null,
          op.initialWeather?.trim() || null,
        );
        opSeq += 1;
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return {
      scenario: this.getScenario(params.scenario.id)!,
      openings: this.listOpenings().filter((o) => o.scenarioId === params.scenario.id),
    };
  }

  /**
   * 原子删除场景及所属开场白；事务内强制执行最后场景保护与独占资产底线守卫，
   * 仅对多场景共享资产（去重后 scenarioIds 长度 > 1）安全移除目标 ID，绝不自动剥离成 []。
   */
  public deleteScenario(scenarioId: string): {
    deletedScenarioId: string;
    removedOpenings: number;
    updatedSharedRefs: number;
  } {
    let removedOpenings = 0;
    let updatedSharedRefs = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const exists = this.db.prepare('SELECT id FROM scenarios WHERE id = ?').get(scenarioId);
      if (!exists) {
        throw new Error(`场景不存在: ${scenarioId}`);
      }
      const scenarioCount = Number(
        (this.db.prepare('SELECT COUNT(*) AS c FROM scenarios').get() as { c: number })?.c || 0,
      );
      if (scenarioCount <= 1) {
        throw new Error('LAST_SCENARIO_PROTECTED: 至少保留一个开局场景');
      }

      const curMeta = this.getMeta();
      const entityRows = this.db
        .prepare('SELECT id, scenario_ids_json FROM entities')
        .all() as Array<{ id: string; scenario_ids_json: string }>;
      const relRows = this.db
        .prepare('SELECT id, scenario_ids_json FROM entity_relations')
        .all() as Array<{ id: string; scenario_ids_json: string }>;

      const entityUpdates: Array<{ id: string; nextIds: string[] }> = [];
      for (const row of entityRows) {
        const ids = normalizeScenarioIds(safeParseJsonArray<string>(row.scenario_ids_json));
        if (!ids.includes(scenarioId)) continue;
        const nextIds = ids.filter((id) => id !== scenarioId);
        if (nextIds.length === 0) {
          throw new Error(`SCENARIO_EXCLUSIVE_ASSETS_EXIST: 词条「${row.id}」仅限定当前场景，拒绝自动变为全共享`);
        }
        entityUpdates.push({ id: row.id, nextIds });
      }

      const relUpdates: Array<{ id: string; nextIds: string[] }> = [];
      for (const row of relRows) {
        const ids = normalizeScenarioIds(safeParseJsonArray<string>(row.scenario_ids_json));
        if (!ids.includes(scenarioId)) continue;
        const nextIds = ids.filter((id) => id !== scenarioId);
        if (nextIds.length === 0) {
          throw new Error(`SCENARIO_EXCLUSIVE_ASSETS_EXIST: 关系「${row.id}」仅限定当前场景，拒绝自动变为全共享`);
        }
        relUpdates.push({ id: row.id, nextIds });
      }

      let directivesChanged = false;
      const nextDirectives = (curMeta.storyDirectives || []).map((d) => {
        const ids = normalizeScenarioIds(d.scenarioIds);
        if (!ids.includes(scenarioId)) return d;
        const nextIds = ids.filter((id) => id !== scenarioId);
        if (nextIds.length === 0) {
          throw new Error(`SCENARIO_EXCLUSIVE_ASSETS_EXIST: 指令「${d.id}」仅限定当前场景，拒绝自动变为全共享`);
        }
        directivesChanged = true;
        updatedSharedRefs += 1;
        return { ...d, scenarioIds: nextIds };
      });

      const openingsCount = this.db
        .prepare('SELECT COUNT(*) AS c FROM openings WHERE scenario_id = ?')
        .get(scenarioId) as { c: number };
      removedOpenings = Number(openingsCount?.c || 0);
      this.db.prepare('DELETE FROM openings WHERE scenario_id = ?').run(scenarioId);
      const deleted = this.db.prepare('DELETE FROM scenarios WHERE id = ?').run(scenarioId);
      if (Number(deleted.changes || 0) === 0) {
        throw new Error(`场景不存在: ${scenarioId}`);
      }

      const updateEntity = this.db.prepare('UPDATE entities SET scenario_ids_json = ? WHERE id = ?');
      for (const item of entityUpdates) {
        updateEntity.run(JSON.stringify(item.nextIds), item.id);
        updatedSharedRefs += 1;
      }

      const updateRel = this.db.prepare('UPDATE entity_relations SET scenario_ids_json = ? WHERE id = ?');
      for (const item of relUpdates) {
        updateRel.run(JSON.stringify(item.nextIds), item.id);
        updatedSharedRefs += 1;
      }

      if (directivesChanged) {
        const mergedMeta = mergeWorldPackMetaPatch(curMeta, { storyDirectives: nextDirectives });
        this.db
          .prepare(
            'INSERT INTO kv_store (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
          )
          .run('meta', JSON.stringify(mergedMeta));
      }

      this.db.exec('COMMIT');
      this.invalidateEntitiesCache();
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { deletedScenarioId: scenarioId, removedOpenings, updatedSharedRefs };
  }

  public reorderScenarios(orderedIds: string[]): WorldPackScenario[] {
    const current = this.listScenarios();
    const currentIds = new Set(current.map((sc) => sc.id));
    if (
      orderedIds.length !== current.length ||
      new Set(orderedIds).size !== orderedIds.length ||
      orderedIds.some((id) => !currentIds.has(id))
    ) {
      throw new Error('场景排序必须完整包含当前作品的每一个场景，且不能重复');
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const updateSeq = this.db.prepare('UPDATE scenarios SET seq = ? WHERE id = ?');
      orderedIds.forEach((id, seq) => updateSeq.run(seq, id));
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.listScenarios();
  }

  public updateScenarioInitialState(scenarioId: string, next: LiveWorldState): WorldPackScenario {
    const res = this.db
      .prepare('UPDATE scenarios SET initial_state_json = ? WHERE id = ?')
      .run(JSON.stringify(next), scenarioId);
    if (Number(res.changes || 0) === 0) throw new Error(`场景不存在: ${scenarioId}`);
    return this.getScenario(scenarioId)!;
  }

  public reorderOpenings(orderedIds: string[]): WorldPackOpening[] {
    const current = this.listOpenings();
    const currentIds = new Set(current.map((opening) => opening.id));
    if (
      orderedIds.length !== current.length ||
      new Set(orderedIds).size !== orderedIds.length ||
      orderedIds.some((id) => !currentIds.has(id))
    ) {
      throw new Error('开场白排序必须完整包含当前作品的每一条开场白，且不能重复');
    }

    this.db.exec('BEGIN');
    try {
      const updateSeq = this.db.prepare('UPDATE openings SET seq = ? WHERE id = ?');
      orderedIds.forEach((id, seq) => updateSeq.run(seq, id));
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.listOpenings();
  }

  public listOpenings(): WorldPackOpening[] {
    const rows = this.db
      .prepare(
        'SELECT id, scenario_id, title, description, content, initial_location, initial_weather FROM openings ORDER BY seq ASC, id ASC',
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      scenarioId: String(r.scenario_id),
      title: String(r.title),
      description: String(r.description),
      content: String(r.content),
      initialLocation: r.initial_location ? String(r.initial_location) : undefined,
      initialWeather: r.initial_weather ? String(r.initial_weather) : undefined,
    }));
  }

  public upsertOpening(opening: WorldPackOpening): WorldPackOpening {
    const existing = this.db.prepare('SELECT seq FROM openings WHERE id = ?').get(opening.id) as
      | { seq: number }
      | undefined;
    let seq = existing?.seq;
    if (seq === undefined) {
      const maxRow = this.db.prepare('SELECT COALESCE(MAX(seq), -1) as m FROM openings').get() as { m: number };
      seq = Number(maxRow?.m ?? -1) + 1;
    }
    this.db
      .prepare(
        `INSERT INTO openings (id, scenario_id, seq, title, description, content, initial_location, initial_weather)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           scenario_id = excluded.scenario_id,
           title = excluded.title,
           description = excluded.description,
           content = excluded.content,
           initial_location = excluded.initial_location,
           initial_weather = excluded.initial_weather`,
      )
      .run(
        opening.id,
        opening.scenarioId,
        seq,
        opening.title,
        opening.description,
        opening.content,
        opening.initialLocation?.trim() || null,
        opening.initialWeather?.trim() || null,
      );
    return this.listOpenings().find((o) => o.id === opening.id)!;
  }

  public deleteOpening(id: string): boolean {
    const res = this.db.prepare('DELETE FROM openings WHERE id = ?').run(id);
    return Number(res.changes || 0) > 0;
  }

  public getEntity(id: string): WorldPackEntity | null {
    return this.listEntities().find((e) => e.id === id) || null;
  }

  public upsertEntity(e: WorldPackEntity): WorldPackEntity {
    const activationPolicy: ActivationPolicy = e.activationPolicy ?? 'semantic';
    const directoryVisibility: DirectoryVisibility =
      e.directoryVisibility ?? defaultDirectoryVisibility(e.category);
    const shortHook = (e.shortHook || deriveShortHook(e.card, e.comment)).trim();
    const attachedLocations = Array.isArray(e.attachedLocations) ? e.attachedLocations.filter(Boolean) : [];
    const triggersJson = e.triggers ? JSON.stringify(e.triggers) : '{}';
    const mvuNames = Array.isArray(e.mvuNames) ? e.mvuNames.filter(Boolean) : [];
    const aliases = Array.isArray(e.aliases) ? e.aliases.filter(Boolean) : [];
    const keywords = Array.isArray(e.keywords) ? e.keywords.filter(Boolean) : [];

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO entities (
            id, comment, category, scenario_ids_json, entity_scope, min_phase, max_phase,
            mvu_names_json, aliases_json, keywords_json, card, content,
            canon_arc_hints_json, activation_policy, directory_visibility,
            short_hook, region, attached_locations_json, triggers_json,
            priority, physiology_anchor
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            comment = excluded.comment,
            category = excluded.category,
            scenario_ids_json = excluded.scenario_ids_json,
            entity_scope = excluded.entity_scope,
            min_phase = excluded.min_phase,
            max_phase = excluded.max_phase,
            mvu_names_json = excluded.mvu_names_json,
            aliases_json = excluded.aliases_json,
            keywords_json = excluded.keywords_json,
            card = excluded.card,
            content = excluded.content,
            canon_arc_hints_json = excluded.canon_arc_hints_json,
            activation_policy = excluded.activation_policy,
            directory_visibility = excluded.directory_visibility,
            short_hook = excluded.short_hook,
            region = excluded.region,
            attached_locations_json = excluded.attached_locations_json,
            triggers_json = excluded.triggers_json,
            priority = excluded.priority,
            physiology_anchor = excluded.physiology_anchor`,
        )
        .run(
          e.id,
          e.comment,
          e.category,
          JSON.stringify(normalizeScenarioIds(e.scenarioIds)),
          e.entityScope || 'single',
          Number(e.minPhase || 1),
          e.maxPhase ?? null,
          JSON.stringify(mvuNames),
          JSON.stringify(aliases),
          JSON.stringify(keywords),
          e.card || '',
          e.content || '',
          JSON.stringify(e.canonArcHints || []),
          activationPolicy,
          directoryVisibility,
          shortHook,
          e.region?.trim() || null,
          JSON.stringify(attachedLocations),
          triggersJson,
          Number(e.priority ?? 100),
          e.physiologyAnchor?.trim() || null,
        );

      this.db.prepare('DELETE FROM entities_fts WHERE entity_id = ?').run(e.id);
      const searchSurface = [
        e.comment,
        ...(e.category === 'character' ? mvuNames : []),
        ...aliases,
        ...keywords,
        e.region || '',
        ...attachedLocations,
        shortHook,
        e.card || '',
        (e.content || '').slice(0, 600),
      ].join(' ');
      this.db
        .prepare('INSERT INTO entities_fts (entity_id, bigrams) VALUES (?, ?)')
        .run(e.id, toChineseBigrams(searchSurface));

      this.db.exec('COMMIT');
      this.invalidateEntitiesCache();
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return this.getEntity(e.id)!;
  }

  public deleteEntity(id: string): boolean {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM entities_fts WHERE entity_id = ?').run(id);
      const res = this.db.prepare('DELETE FROM entities WHERE id = ?').run(id);
      this.db.exec('COMMIT');
      this.invalidateEntitiesCache();
      return Number(res.changes || 0) > 0;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public upsertRelation(rel: WorldPackRelation): WorldPackRelation {
    this.db
      .prepare(
        `INSERT INTO entity_relations (id, from_name, to_name, relation_type, description, min_phase, auto_pull, scenario_ids_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           from_name = excluded.from_name,
           to_name = excluded.to_name,
           relation_type = excluded.relation_type,
           description = excluded.description,
           min_phase = excluded.min_phase,
           auto_pull = excluded.auto_pull,
           scenario_ids_json = excluded.scenario_ids_json`,
      )
      .run(
        rel.id,
        rel.fromName.trim(),
        rel.toName.trim(),
        rel.relationType.trim(),
        rel.description.trim(),
        Number(rel.minPhase || 1),
        rel.autoPull ? 1 : 0,
        JSON.stringify(normalizeScenarioIds(rel.scenarioIds)),
      );
    return this.listRelations().find((r) => r.id === rel.id)!;
  }

  public deleteRelation(id: string): boolean {
    const res = this.db.prepare('DELETE FROM entity_relations WHERE id = ?').run(id);
    return Number(res.changes || 0) > 0;
  }

  public reorderEntityPriorities(orderedIds: string[]): WorldPackEntity[] {
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      throw new Error('orderedIds 必须是非空的词条 ID 数组');
    }
    const cleanIds = orderedIds.map((id) => (typeof id === 'string' ? id.trim() : ''));
    if (cleanIds.some((id) => !id) || new Set(cleanIds).size !== cleanIds.length) {
      throw new Error('orderedIds 必须是不重复的非空词条 ID 数组');
    }
    const all = this.listEntities();
    const byId = new Map(all.map((entity) => [entity.id, entity]));
    const targets: WorldPackEntity[] = [];
    for (const id of cleanIds) {
      const entity = byId.get(id);
      if (!entity) throw new Error(`词条不存在: ${id}`);
      targets.push(entity);
    }
    const sortedDesc = targets
      .map((entity) => Math.round(Number(entity.priority ?? 100)))
      .sort((a, b) => b - a);
    const slots = [...sortedDesc];
    for (let i = slots.length - 2; i >= 0; i -= 1) {
      if (slots[i] <= slots[i + 1]) {
        slots[i] = slots[i + 1] + 1;
      }
    }
    const updateStmt = this.db.prepare('UPDATE entities SET priority = ? WHERE id = ?');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (let idx = 0; idx < cleanIds.length; idx += 1) {
        updateStmt.run(slots[idx], cleanIds[idx]);
      }
      this.db.exec('COMMIT');
      this.invalidateEntitiesCache();
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.listEntities();
  }

  public listEntities(options?: { phase?: number; includeConstant?: boolean }): WorldPackEntity[] {
    let all: WorldPackEntity[];
    if (this.entitiesCache && this.entitiesCache.version === this.entitiesVersion) {
      all = this.entitiesCache.all;
    } else {
      const rows = this.db
        .prepare('SELECT * FROM entities ORDER BY priority DESC, id ASC')
        .all() as Array<Record<string, unknown>>;
      all = rows.map((r) => {
        const category = String(r.category) as WorldPackEntity['category'];
        const rawPolicy = String(r.activation_policy || '');
        const activationPolicy: ActivationPolicy =
          rawPolicy === 'always' || rawPolicy === 'auto' || rawPolicy === 'semantic'
            ? rawPolicy
            : 'semantic';
        const rawVis = String(r.directory_visibility || '');
        const directoryVisibility: DirectoryVisibility =
          rawVis === 'auto' || rawVis === 'hidden' || rawVis === 'always'
            ? rawVis
            : defaultDirectoryVisibility(category);
        const card = String(r.card || '');
        const comment = String(r.comment);
        const shortHook = String(r.short_hook || '').trim() || deriveShortHook(card, comment);
        const attachedLocations = safeParseJsonArray<string>(r.attached_locations_json);
        const scenarioIds = normalizeScenarioIds(safeParseJsonArray<string>(r.scenario_ids_json));

        return {
          id: String(r.id),
          comment,
          category,
          ...(scenarioIds.length > 0 ? { scenarioIds } : {}),
          entityScope: (String(r.entity_scope) === 'group' ? 'group' : 'single') as 'single' | 'group',
          minPhase: Number(r.min_phase || 1),
          maxPhase: r.max_phase !== null && r.max_phase !== undefined ? Number(r.max_phase) : null,
          mvuNames: safeParseJsonArray<string>(r.mvu_names_json),
          aliases: safeParseJsonArray<string>(r.aliases_json),
          keywords: safeParseJsonArray<string>(r.keywords_json),
          card,
          content: String(r.content || ''),
          canonArcHints: safeParseJsonArray<CanonArcHint>(r.canon_arc_hints_json),
          activationPolicy,
          directoryVisibility,
          shortHook,
          region: r.region ? String(r.region) : undefined,
          attachedLocations,
          triggers: parseTriggersSafe(r.triggers_json),
          priority: Number(r.priority ?? 100),
          physiologyAnchor: r.physiology_anchor ? String(r.physiology_anchor) : undefined,
        };
      });
      this.entitiesCache = { version: this.entitiesVersion, all };
    }

    return all.filter((e) => {
      if (options?.includeConstant === false && e.activationPolicy === 'always') {
        return false;
      }
      if (options?.phase !== undefined) {
        if (e.minPhase > options.phase) return false;
        if (e.maxPhase !== null && e.maxPhase < options.phase) return false;
      }
      return true;
    });
  }

  public listRelations(phase?: number): WorldPackRelation[] {
    const rows = this.db
      .prepare('SELECT * FROM entity_relations ORDER BY min_phase ASC, id ASC')
      .all() as Array<Record<string, unknown>>;
    return rows
      .map((r) => {
        const scenarioIds = normalizeScenarioIds(safeParseJsonArray<string>(r.scenario_ids_json));
        return {
          id: String(r.id),
          fromName: String(r.from_name),
          toName: String(r.to_name),
          relationType: String(r.relation_type),
          description: String(r.description),
          minPhase: Number(r.min_phase || 1),
          autoPull: Number(r.auto_pull || 0) === 1,
          ...(scenarioIds.length > 0 ? { scenarioIds } : {}),
        };
      })
      .filter((rel) => (phase === undefined ? true : rel.minPhase <= phase));
  }

  public listEntitiesForScenario(
    scenarioId: string,
    options?: { phase?: number; includeConstant?: boolean },
  ): WorldPackEntity[] {
    return this.listEntities(options).filter((e) => isVisibleInScenario(e, scenarioId));
  }

  public listRelationsForScenario(scenarioId: string, phase?: number): WorldPackRelation[] {
    return this.listRelations(phase).filter((r) => isVisibleInScenario(r, scenarioId));
  }

  /**
   * 为本轮激活/在场人物提取 1-hop 结构化关系边，确保拆成「一实体一行」后丝毫不丢群像联动脉络。
   * 传入 protagonistName 时：`{{user}}` / `{{protagonist}}` 端点按当前存档真实主角名匹配，
   * 且仅在读取返回的副本中展开占位符（绝不改写库内原始 entity_relations 行）。
   */
  public getRelationsForNames(
    names: string[],
    phase: number,
    limit = 16,
    protagonistName?: string,
    scenarioId?: string,
  ): WorldPackRelation[] {
    const name = typeof protagonistName === 'string' ? protagonistName.trim() : '';
    if (names.length === 0 && !name) return [];
    const nameSet = new Set(names);
    if (name) nameSet.add(name);
    const matchesEndpoint = (endpoint: string): boolean =>
      nameSet.has(endpoint) || (Boolean(name) && isProtagonistPlaceholder(endpoint));
    const all = scenarioId ? this.listRelationsForScenario(scenarioId, phase) : this.listRelations(phase);
    const both: WorldPackRelation[] = [];
    const one: WorldPackRelation[] = [];
    for (const rel of all) {
      const f = matchesEndpoint(rel.fromName);
      const t = matchesEndpoint(rel.toName);
      if (f && t) both.push(rel);
      else if (f || t) one.push(rel);
    }
    const matched = [...both, ...one].slice(0, limit);
    if (!name) return matched;
    return matched.map((rel) => expandRelationPlaceholders(rel, name));
  }

  /**
   * 0ms 强绑定 autoPull 关系拉取：返回与已激活实体强绑定的对端实体名列表。
   * 传入 protagonistName 时同样支持占位符端点匹配并将返回结果展开为真实主角名。
   */
  public getAutoPullNeighbors(
    seedNames: string[],
    phase: number,
    protagonistName?: string,
    scenarioId?: string,
  ): Array<{ targetName: string; relation: WorldPackRelation }> {
    const name = typeof protagonistName === 'string' ? protagonistName.trim() : '';
    if (seedNames.length === 0 && !name) return [];
    const seedSet = new Set(seedNames);
    if (name) seedSet.add(name);
    const matchesSeed = (endpoint: string): boolean =>
      seedSet.has(endpoint) || (Boolean(name) && isProtagonistPlaceholder(endpoint));
    const resolveEndpoint = (endpoint: string): string =>
      name && isProtagonistPlaceholder(endpoint) ? name : endpoint;
    const all = (scenarioId ? this.listRelationsForScenario(scenarioId, phase) : this.listRelations(phase)).filter(
      (r) => r.autoPull,
    );
    const out: Array<{ targetName: string; relation: WorldPackRelation }> = [];
    const seen = new Set<string>();
    for (const rel of all) {
      const fIn = matchesSeed(rel.fromName);
      const tIn = matchesSeed(rel.toName);
      const expanded = name ? expandRelationPlaceholders(rel, name) : rel;
      if (fIn && !tIn) {
        const target = resolveEndpoint(rel.toName);
        if (!seen.has(target)) {
          seen.add(target);
          out.push({ targetName: target, relation: expanded });
        }
      } else if (tIn && !fIn) {
        const target = resolveEndpoint(rel.fromName);
        if (!seen.has(target)) {
          seen.add(target);
          out.push({ targetName: target, relation: expanded });
        }
      }
    }
    return out;
  }

  public searchEntitiesByText(queryText: string, limit = 16, scenarioId?: string): string[] {
    const bigrams = toChineseBigrams(queryText)
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .slice(0, 24);
    if (bigrams.length === 0) return [];
    const ftsQuery = bigrams.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
    try {
      const fetchLimit = scenarioId ? Math.max(limit * 6, 120) : limit;
      const rows = this.db
        .prepare('SELECT entity_id FROM entities_fts WHERE entities_fts MATCH ? ORDER BY bm25(entities_fts) LIMIT ?')
        .all(ftsQuery, fetchLimit) as Array<{ entity_id: string }>;
      const ids = rows.map((r) => r.entity_id);
      if (!scenarioId) return ids;
      const visible = new Set(this.listEntitiesForScenario(scenarioId).map((e) => e.id));
      return ids.filter((id) => visible.has(id)).slice(0, limit);
    } catch {
      return [];
    }
  }

  public close(): void {
    this.db.close();
  }
}
