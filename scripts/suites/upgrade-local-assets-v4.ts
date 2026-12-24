import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, PRESETS_DIR, PROJECT_ROOT, WORLDPACKS_DIR } from '../../src/server/config.js';
import { WORLDPACK_SCHEMA_VERSION } from '../../src/server/db/schema-version.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import {
  buildDefaultNativePreset,
  DEFAULT_NATIVE_PRESET_ID,
  normalizePresetDocument,
  PRESET_SCHEMA_VERSION,
} from '../../src/server/preset/preset-engine.js';
import { lintWorldPack } from '../../src/shared/worldpack-linter.js';
import type {
  LiveWorldState,
  PresetDocument,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
} from '../../src/shared/types.js';

type JsonRecord = Record<string, unknown>;

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function stringArray(raw: unknown): string[] {
  const value = parseJson<unknown>(raw, []);
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function readEntity(row: JsonRecord): WorldPackEntity {
  const constantFlag = Number(row.constant) === 1;
  const rawPolicy = cleanText(row.activation_policy);
  const activationPolicy: WorldPackEntity['activationPolicy'] =
    rawPolicy === 'always' || rawPolicy === 'auto' || rawPolicy === 'semantic'
      ? rawPolicy
      : constantFlag
        ? 'always'
        : 'semantic';
  const rawVisibility = cleanText(row.directory_visibility);
  const directoryVisibility: WorldPackEntity['directoryVisibility'] =
    rawVisibility === 'auto' || rawVisibility === 'hidden' || rawVisibility === 'always'
      ? rawVisibility
      : 'auto';
  const physiologyAnchor = cleanText(row.physiology_anchor);
  return {
    id: cleanText(row.id),
    comment: cleanText(row.comment),
    category: cleanText(row.category) as WorldPackEntity['category'],
    entityScope: row.entity_scope === 'group' ? 'group' : 'single',
    minPhase: Number(row.min_phase) || 1,
    maxPhase: row.max_phase === null || row.max_phase === undefined ? null : Number(row.max_phase),
    mvuNames: stringArray(row.mvu_names_json),
    aliases: stringArray(row.aliases_json),
    keywords: stringArray(row.keywords_json),
    card: cleanText(row.card),
    content: cleanText(row.content),
    canonArcHints: parseJson(row.canon_arc_hints_json, []),
    activationPolicy,
    directoryVisibility,
    shortHook: cleanText(row.short_hook),
    region: cleanText(row.region) || undefined,
    attachedLocations: stringArray(row.attached_locations_json),
    triggers: parseJson(row.triggers_json, {}),
    priority: Number.isFinite(Number(row.priority)) ? Number(row.priority) : 100,
    ...(physiologyAnchor ? { physiologyAnchor } : {}),
  };
}

function readOpening(row: JsonRecord): WorldPackOpening {
  const initialWeather = cleanText(row.initial_weather);
  return {
    id: cleanText(row.id),
    scenarioId: 'scenario_default',
    title: cleanText(row.title),
    description: cleanText(row.description),
    content: cleanText(row.content),
    initialLocation: cleanText(row.initial_location) || undefined,
    ...(initialWeather ? { initialWeather } : {}),
  };
}

function readRelation(row: JsonRecord): WorldPackRelation {
  return {
    id: cleanText(row.id),
    fromName: cleanText(row.from_name),
    toName: cleanText(row.to_name),
    relationType: cleanText(row.relation_type),
    description: cleanText(row.description),
    minPhase: Number(row.min_phase) || 1,
    autoPull: Number(row.auto_pull) === 1,
  };
}

function readKv(db: DatabaseSync, key: string): unknown {
  const row = db.prepare('SELECT value_json FROM kv_store WHERE key = ?').get(key) as
    | { value_json: string }
    | undefined;
  if (!row) throw new Error(`WorldPack 缺少 ${key}`);
  return JSON.parse(row.value_json) as unknown;
}

function backupDatabase(source: string, backup: string): void {
  const db = new DatabaseSync(source);
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const escaped = backup.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escaped}'`);
  } finally {
    db.close();
  }
}

function upgradePreset(source: string, backupDir: string): boolean {
  const raw = JSON.parse(fs.readFileSync(source, 'utf8')) as JsonRecord;
  const version = Number(raw.schemaVersion || 0);
  if (version === PRESET_SCHEMA_VERSION) return false;
  if (version !== 4) {
    throw new Error(`拒绝升级 ${source}：仅支持 Preset v4，当前为 v${version}`);
  }

  fs.copyFileSync(source, path.join(backupDir, path.basename(source)));
  const doc: PresetDocument =
    raw.id === DEFAULT_NATIVE_PRESET_ID
      ? (() => {
          const nativeDoc = buildDefaultNativePreset();
          if (raw.spec && typeof raw.spec === 'object') {
            const rawSpec = raw.spec as Record<string, unknown>;
            const minVal = Number(rawSpec.targetMinChars);
            const maxVal = Number(rawSpec.targetMaxChars);
            const effectiveMin = Number.isFinite(minVal) && minVal >= 50
              ? Math.round(minVal)
              : (nativeDoc.spec?.targetMinChars ?? 2200);
            nativeDoc.spec = {
              targetMinChars: effectiveMin,
              ...(Number.isFinite(maxVal) && maxVal >= effectiveMin ? { targetMaxChars: Math.round(maxVal) } : {}),
              ...(rawSpec.narrativeCadence === 'novel' || rawSpec.narrativeCadence === 'dialogue'
                ? { narrativeCadence: rawSpec.narrativeCadence }
                : {}),
              ...(Array.isArray(rawSpec.actionRepeatBlacklist)
                ? { actionRepeatBlacklist: rawSpec.actionRepeatBlacklist.map((s) => String(s).trim()).filter(Boolean) }
                : {}),
            };
          }
          if (Array.isArray(raw.textRules)) {
            nativeDoc.textRules = raw.textRules as PresetDocument['textRules'];
          }
          return nativeDoc;
        })()
      : {
          ...(raw as unknown as PresetDocument),
          schemaVersion: PRESET_SCHEMA_VERSION,
          sourceFormat: 'dreamforge',
          updatedAt: Date.now(),
        };

  const normalized = normalizePresetDocument(doc);
  if (!normalized) throw new Error(`预设升级后未通过 v${PRESET_SCHEMA_VERSION} 校验：${source}`);

  const temp = path.join(path.dirname(source), `.${path.basename(source)}.upgrade-${process.pid}.tmp`);
  fs.writeFileSync(temp, JSON.stringify(normalized, null, 2), 'utf8');
  fs.renameSync(temp, source);
  console.log(`✅ 已升级 ${path.relative(PROJECT_ROOT, source)} 为 Preset v${PRESET_SCHEMA_VERSION}`);
  return true;
}

function upgradeWorldPack(source: string, backupDir: string): boolean {
  const probe = new DatabaseSync(source, { readOnly: true });
  let version = 0;
  try {
    version = Number(probe.prepare('PRAGMA user_version').get()?.user_version || 0);
  } finally {
    probe.close();
  }
  if (version === WORLDPACK_SCHEMA_VERSION) return false;
  if (version !== 3) {
    throw new Error(`拒绝升级 ${source}：仅支持 WorldPack v3，当前为 v${version}`);
  }

  const backup = path.join(backupDir, path.basename(source));
  backupDatabase(source, backup);

  const db = new DatabaseSync(source, { readOnly: true });
  let meta: WorldPackMeta & JsonRecord;
  let initialState: LiveWorldState;
  let entities: WorldPackEntity[];
  let openings: WorldPackOpening[];
  let relations: WorldPackRelation[];
  try {
    meta = structuredClone(readKv(db, 'meta')) as WorldPackMeta & JsonRecord;
    initialState = readKv(db, 'initial_state') as LiveWorldState;
    entities = (db.prepare('SELECT * FROM entities').all() as unknown as JsonRecord[]).map(readEntity);
    openings = (db.prepare('SELECT * FROM openings ORDER BY seq ASC').all() as unknown as JsonRecord[]).map(readOpening);
    relations = (db.prepare('SELECT * FROM entity_relations ORDER BY min_phase ASC, id ASC').all() as unknown as JsonRecord[]).map(readRelation);
  } finally {
    db.close();
  }

  // 1. 提取旧 styleFingerprint / narrativeCadence 到作品专属预设（若有自定义值）
  const legacyStyle = (meta.styleFingerprint && typeof meta.styleFingerprint === 'object'
    ? meta.styleFingerprint
    : null) as { targetMinChars?: unknown; targetMaxChars?: unknown; actionRepeatBlacklist?: unknown } | null;
  const legacyGuidance = (meta.narrativeGuidance && typeof meta.narrativeGuidance === 'object'
    ? meta.narrativeGuidance
    : null) as JsonRecord | null;
  const legacyCadence =
    legacyGuidance?.narrativeCadence === 'novel' || legacyGuidance?.narrativeCadence === 'dialogue'
      ? legacyGuidance.narrativeCadence
      : undefined;
  const legacyMin = Number(legacyStyle?.targetMinChars);
  const legacyMax = Number(legacyStyle?.targetMaxChars);
  const legacyBlacklist = Array.isArray(legacyStyle?.actionRepeatBlacklist)
    ? legacyStyle.actionRepeatBlacklist.map((x) => String(x).trim()).filter(Boolean)
    : [];

  const exclusiveId = `preset_${meta.id}_v5`.replace(/[^a-zA-Z0-9_\-]/g, '_');
  const exclusivePath = path.join(PRESETS_DIR, `${exclusiveId}.preset.json`);
  const hasCustomSpec =
    !fs.existsSync(exclusivePath) &&
    (Number.isFinite(legacyMin) || Number.isFinite(legacyMax) || Boolean(legacyCadence) || legacyBlacklist.length > 0);
  if (hasCustomSpec) {
    const nativePath = path.join(PRESETS_DIR, `${DEFAULT_NATIVE_PRESET_ID}.preset.json`);
    const basePreset = fs.existsSync(nativePath)
      ? (normalizePresetDocument(JSON.parse(fs.readFileSync(nativePath, 'utf8'))) || buildDefaultNativePreset())
      : buildDefaultNativePreset();
    const targetMinChars = Number.isFinite(legacyMin) && legacyMin >= 50 ? Math.round(legacyMin) : (basePreset.spec?.targetMinChars ?? 2200);
    const targetMaxChars =
      Number.isFinite(legacyMax) && legacyMax >= targetMinChars ? Math.round(legacyMax) : basePreset.spec?.targetMaxChars;
    const exclusivePreset = normalizePresetDocument({
      ...structuredClone(basePreset),
      id: exclusiveId,
      name: meta.title || meta.id,
      ownerWorldPackId: meta.id,
      schemaVersion: PRESET_SCHEMA_VERSION,
      updatedAt: Date.now(),
      spec: {
        targetMinChars,
        ...(targetMaxChars !== undefined ? { targetMaxChars } : {}),
        ...(legacyCadence ? { narrativeCadence: legacyCadence } : {}),
        ...(legacyBlacklist.length > 0 ? { actionRepeatBlacklist: legacyBlacklist } : {}),
      },
    });
    if (exclusivePreset) {
      fs.mkdirSync(PRESETS_DIR, { recursive: true });
      fs.writeFileSync(exclusivePath, JSON.stringify(exclusivePreset, null, 2), 'utf8');
      console.log(`📌 为作品「${meta.title}」迁移生成专属预设 ${exclusivePreset.id}`);
    }
  }

  delete meta.styleFingerprint;
  if (legacyGuidance) {
    delete legacyGuidance.narrativeCadence;
  }

  // 2. 主题与字体迁移（移除 parchment_fantasy / fantasy_serif）
  if (meta.uiConfig && typeof meta.uiConfig === 'object') {
    const ui = meta.uiConfig as JsonRecord;
    if (ui.themePreset === 'parchment_fantasy') ui.themePreset = 'classic_ink';
    if (ui.fontPreset === 'fantasy_serif') ui.fontPreset = 'classic_serif';
  }
  meta.schemaVersion = WORLDPACK_SCHEMA_VERSION;

  const report = lintWorldPack({ meta, scenarios: [{ id: 'scenario_default', title: '默认开局', initialState }], entities, openings, relations });
  if (!report.ok) {
    throw new Error(
      `升级后 WorldPack 未通过 lint 校验 (${source})：${report.errors.map((err) => err.message).join('；')}`,
    );
  }

  const temp = path.join(path.dirname(source), `.${path.basename(source)}.upgrade-${process.pid}.tmp`);
  fs.rmSync(temp, { force: true });
  const upgraded = new WorldPackStore(temp);
  try {
    upgraded.writeBundle({ meta, scenarios: [{ id: 'scenario_default', title: '默认开局', initialState }], entities, openings, relations });
  } finally {
    upgraded.close();
  }

  for (const suffix of ['-wal', '-shm']) {
    fs.rmSync(`${source}${suffix}`, { force: true });
  }
  fs.copyFileSync(temp, source);
  fs.rmSync(temp, { force: true });
  console.log(`✅ 已升级 ${path.relative(PROJECT_ROOT, source)} 为 WorldPack v${WORLDPACK_SCHEMA_VERSION}（备份：${path.relative(PROJECT_ROOT, backup)}）`);
  return true;
}

function upgradeUiState(backupDir: string): boolean {
  const uiStatePath = path.join(DATA_DIR, 'ui-state.json');
  if (!fs.existsSync(uiStatePath)) return false;
  const raw = JSON.parse(fs.readFileSync(uiStatePath, 'utf8')) as JsonRecord;
  const theme = raw.theme as JsonRecord | undefined;
  if (!theme) return false;
  let changed = false;
  if (theme.themePreset === 'parchment_fantasy') {
    theme.themePreset = 'classic_ink';
    changed = true;
  }
  if (theme.fontPreset === 'fantasy_serif') {
    theme.fontPreset = 'classic_serif';
    changed = true;
  }
  if (!changed) return false;
  fs.copyFileSync(uiStatePath, path.join(backupDir, 'ui-state.json'));
  fs.writeFileSync(uiStatePath, JSON.stringify(raw, null, 2), 'utf8');
  console.log('✅ 已清理 data/ui-state.json 中已下线的主题/字体选项');
  return true;
}

function main(): void {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(DATA_DIR, 'backups', `pre-v011-${stamp}`);
  fs.mkdirSync(backupDir, { recursive: true });

  let upgradedPresets = 0;
  if (fs.existsSync(PRESETS_DIR)) {
    const files = fs.readdirSync(PRESETS_DIR).filter((file) => file.endsWith('.preset.json')).sort();
    for (const file of files) {
      if (upgradePreset(path.join(PRESETS_DIR, file), backupDir)) upgradedPresets += 1;
    }
  }

  let upgradedWorldPacks = 0;
  if (fs.existsSync(WORLDPACKS_DIR)) {
    const files = fs.readdirSync(WORLDPACKS_DIR).filter((file) => file.endsWith('.worldpack.sqlite')).sort();
    for (const file of files) {
      if (upgradeWorldPack(path.join(WORLDPACKS_DIR, file), backupDir)) upgradedWorldPacks += 1;
    }
  }

  const cleanedUi = upgradeUiState(backupDir);
  console.log(`完成：升级预设 ${upgradedPresets} 个，升级 WorldPack ${upgradedWorldPacks} 个${cleanedUi ? '，并更新 ui-state.json' : ''}。`);
  console.log(`备份目录：${path.relative(PROJECT_ROOT, backupDir)}`);
}

try {
  main();
} catch (error) {
  console.error('❌ 本地资产升级失败：', error);
  process.exit(1);
}
