import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, PRESETS_DIR, PROJECT_ROOT, WORLDPACKS_DIR } from '../../src/server/config.js';
import { WORLDPACK_SCHEMA_VERSION } from '../../src/server/db/schema-version.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { buildDefaultNativePreset, normalizePresetDocument } from '../../src/server/preset/preset-engine.js';
import { hasVolatileCondition } from '../../src/shared/world-capabilities.js';
import { lintWorldPack } from '../../src/shared/worldpack-linter.js';
import type {
  LiveWorldState,
  PresetDocument,
  PresetModule,
  PresetSlot,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
} from '../../src/shared/types.js';

type JsonRecord = Record<string, unknown>;

const LONG_TEXT_FIELDS = [
  'protagonistProfile',
  'companionProfile',
  'companionArcGuidance',
  'storyFramework',
  'systemRules',
  'sandboxRules',
] as const;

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

function appendUniqueContent(current: string, addition: string): string {
  const left = current.trim();
  const right = addition.trim();
  if (!right || left.includes(right)) return left;
  return left ? `${left}\n\n${right}` : right;
}

function sanitizeMeta(raw: JsonRecord): WorldPackMeta {
  const meta = structuredClone(raw) as unknown as WorldPackMeta & JsonRecord;
  for (const field of LONG_TEXT_FIELDS) delete meta[field];
  delete meta.companionName;

  if (meta.styleFingerprint) {
    const style = meta.styleFingerprint as JsonRecord;
    delete style.bannedClichés;
    delete style.dialogueMedianChars;
    delete style.noColonRatioTarget;
  }
  if (meta.narrativeGuidance) {
    const guidance = meta.narrativeGuidance as unknown as JsonRecord;
    delete guidance.scriptStateLabels;
    delete guidance.worldTickGuidance;
    if (typeof guidance.antiComplianceDefault === 'string') {
      const cleaned = guidance.antiComplianceDefault.trim();
      if (cleaned) guidance.antiComplianceDefault = cleaned;
      else delete guidance.antiComplianceDefault;
    } else if (guidance.antiComplianceDefault === null) {
      delete guidance.antiComplianceDefault;
    }
  }
  if (meta.calendarConfig) {
    const calendar = meta.calendarConfig as unknown as JsonRecord;
    const rawApp = calendar.protagonistAppearance as JsonRecord | null | undefined;
    if (rawApp && typeof rawApp === 'object') {
      const note = cleanText(rawApp.note);
      const minAge = Number(rawApp.minAge);
      if (note || (Number.isFinite(minAge) && minAge > 0)) {
        calendar.protagonistAppearance = {
          minAge: Number.isFinite(minAge) && minAge >= 0 ? minAge : 0,
          note,
        };
      } else {
        delete calendar.protagonistAppearance;
      }
    } else if (rawApp === null) {
      delete calendar.protagonistAppearance;
    }
  }
  if (meta.uiConfig) {
    const ui = meta.uiConfig as JsonRecord;
    const rawTerm = ui.terminology as JsonRecord | null | undefined;
    if (rawTerm && typeof rawTerm === 'object') {
      const cleanedTerm: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawTerm)) {
        if (typeof v === 'string' && v.trim()) cleanedTerm[k] = v.trim();
      }
      if (Object.keys(cleanedTerm).length > 0) ui.terminology = cleanedTerm;
      else delete ui.terminology;
    } else if (rawTerm === null) {
      delete ui.terminology;
    }
  }
  meta.schemaVersion = WORLDPACK_SCHEMA_VERSION;
  return meta;
}

function baseEntity(params: {
  id: string;
  comment: string;
  content: string;
  category: WorldPackEntity['category'];
  mvuNames?: string[];
  priority?: number;
}): WorldPackEntity {
  return {
    id: params.id,
    comment: params.comment,
    category: params.category,
    entityScope: 'single',
    minPhase: 1,
    maxPhase: null,
    mvuNames: params.mvuNames || [],
    aliases: [],
    keywords: [params.comment],
    card: '',
    content: params.content,
    constant: true,
    activationPolicy: 'always',
    directoryVisibility: params.category === 'character' ? 'auto' : 'hidden',
    priority: params.priority ?? 80,
  };
}

function mergeConstantEntry(
  entities: WorldPackEntity[],
  params: Parameters<typeof baseEntity>[0],
): void {
  const existing =
    entities.find((entity) => entity.id === params.id) ||
    entities.find((entity) => entity.comment === params.comment) ||
    (params.category === 'character' && params.mvuNames?.length
      ? entities.find(
          (entity) =>
            entity.category === 'character' &&
            !hasVolatileCondition(entity.triggers) &&
            params.mvuNames?.some((name) => entity.mvuNames.includes(name)),
        )
      : undefined);
  if (existing) {
    existing.content = appendUniqueContent(existing.content, params.content);
    existing.constant = true;
    existing.activationPolicy = 'always';
    if (params.mvuNames?.length) {
      existing.mvuNames = Array.from(new Set([...existing.mvuNames, ...params.mvuNames]));
    }
    return;
  }
  entities.push(baseEntity(params));
}

function migrateMetaText(entities: WorldPackEntity[], rawMeta: JsonRecord): void {
  const protagonistName = cleanText(rawMeta.protagonistName);
  const companionName = cleanText(rawMeta.companionName);
  const protagonistProfile = cleanText(rawMeta.protagonistProfile);
  const companionProfile = cleanText(rawMeta.companionProfile);
  const companionArcGuidance = cleanText(rawMeta.companionArcGuidance);

  if (protagonistProfile) {
    mergeConstantEntry(entities, {
      id: 'ent_migrated_protagonist_profile',
      comment: '主角档案',
      content: protagonistProfile,
      category: 'culture',
      mvuNames: [],
      priority: 90,
    });
  }
  if (companionProfile || companionArcGuidance) {
    mergeConstantEntry(entities, {
      id: 'ent_migrated_companion_profile',
      comment: companionName ? `${companionName}档案` : '重要互动角色档案',
      content: [companionProfile, companionArcGuidance].filter(Boolean).join('\n\n'),
      category: companionName ? 'character' : 'rule',
      mvuNames: companionName ? [companionName] : [],
      priority: 85,
    });
  }
  const entries: Array<{ field: (typeof LONG_TEXT_FIELDS)[number]; id: string; comment: string; category: WorldPackEntity['category']; priority: number }> = [
    { field: 'storyFramework', id: 'ent_migrated_world_framework', comment: '世界观总纲', category: 'culture', priority: 80 },
    { field: 'systemRules', id: 'ent_migrated_system_rules', comment: '核心规则', category: 'rule', priority: 75 },
    { field: 'sandboxRules', id: 'ent_migrated_sandbox_rules', comment: '沙盒边界', category: 'rule', priority: 70 },
  ];
  for (const entry of entries) {
    const content = cleanText(rawMeta[entry.field]);
    if (content) {
      mergeConstantEntry(entities, {
        id: entry.id,
        comment: entry.comment,
        content,
        category: entry.category,
        priority: entry.priority,
      });
    }
  }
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
  const card = cleanText(row.card);
  const comment = cleanText(row.comment);
  const physiologyAnchor = cleanText(row.physiology_anchor);
  const content = cleanText(row.content);
  return {
    id: cleanText(row.id),
    comment,
    category: cleanText(row.category) as WorldPackEntity['category'],
    entityScope: row.entity_scope === 'group' ? 'group' : 'single',
    minPhase: Number(row.min_phase) || 1,
    maxPhase: row.max_phase === null || row.max_phase === undefined ? null : Number(row.max_phase),
    mvuNames: stringArray(row.mvu_names_json),
    aliases: stringArray(row.aliases_json),
    keywords: stringArray(row.keywords_json),
    card,
    content,
    canonArcHints: parseJson(row.canon_arc_hints_json, []),
    constant: activationPolicy === 'always',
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

function upgradeWorldPack(source: string, backupDir: string): boolean {
  const probe = new DatabaseSync(source, { readOnly: true });
  let version = 0;
  try {
    version = Number(probe.prepare('PRAGMA user_version').get()?.user_version || 0);
  } finally {
    probe.close();
  }
  if (version === WORLDPACK_SCHEMA_VERSION) return false;
  if (version !== 2) {
    throw new Error(`拒绝升级 ${source}：仅支持 WorldPack v2，当前为 v${version}`);
  }

  const backup = path.join(backupDir, path.basename(source));
  backupDatabase(source, backup);

  const db = new DatabaseSync(source, { readOnly: true });
  let meta: WorldPackMeta;
  let initialState: LiveWorldState;
  let entities: WorldPackEntity[];
  let openings: WorldPackOpening[];
  let relations: WorldPackRelation[];
  try {
    const rawMeta = readKv(db, 'meta') as JsonRecord;
    initialState = readKv(db, 'initial_state') as LiveWorldState;
    entities = (db.prepare('SELECT * FROM entities').all() as unknown as JsonRecord[]).map(readEntity);
    openings = (db.prepare('SELECT * FROM openings ORDER BY seq ASC').all() as unknown as JsonRecord[]).map(readOpening);
    relations = (db.prepare('SELECT * FROM entity_relations ORDER BY min_phase ASC, id ASC').all() as unknown as JsonRecord[]).map(readRelation);
    migrateMetaText(entities, rawMeta);
    meta = sanitizeMeta(rawMeta);
  } finally {
    db.close();
  }

  const report = lintWorldPack({ meta, initialState, entities, openings, relations });
  if (!report.ok) {
    throw new Error(
      `升级后 WorldPack 未通过 lint 校验 (${source})：${report.errors.map((err) => err.message).join('；')}`,
    );
  }

  const temp = path.join(path.dirname(source), `.${path.basename(source)}.upgrade-${process.pid}.tmp`);
  fs.rmSync(temp, { force: true });
  const upgraded = new WorldPackStore(temp);
  try {
    upgraded.writeBundle({ meta, initialState, entities, openings, relations });
  } finally {
    upgraded.close();
  }

  for (const suffix of ['-wal', '-shm']) {
    fs.rmSync(`${source}${suffix}`, { force: true });
  }
  fs.copyFileSync(temp, source);
  fs.rmSync(temp, { force: true });
  console.log(`✅ 已升级 ${path.relative(PROJECT_ROOT, source)}（备份：${path.relative(PROJECT_ROOT, backup)}）`);
  return true;
}

function neutralizeCompanionMacros(value: string): string {
  return value
    .replace(/即便是亲近的\s*\{\{(?:companion|char)\}\}/gi, '即便是亲近之人')
    .replace(/\{\{(?:companion|char)\}\}/gi, '重要互动角色');
}

function upgradePreset(source: string, backupDir: string): boolean {
  const raw = JSON.parse(fs.readFileSync(source, 'utf8')) as JsonRecord;
  const version = Number(raw.schemaVersion || 0);
  if (version === 4) return false;
  if (version !== 2 && version !== 3) {
    throw new Error(`拒绝升级 ${source}：仅支持 Preset v2/v3，当前为 v${version}`);
  }

  fs.copyFileSync(source, path.join(backupDir, path.basename(source)));
  let doc: PresetDocument;
  if (raw.id === 'dreamforge-native') {
    doc = buildDefaultNativePreset();
  } else {
    const sourceSpec = (raw.spec && typeof raw.spec === 'object' ? raw.spec : {}) as JsonRecord;
    const targetMinChars = Number(sourceSpec.targetMinChars);
    const targetMaxChars = Number(sourceSpec.targetMaxChars);
    const minChars = Number.isFinite(targetMinChars) && targetMinChars >= 50 ? Math.round(targetMinChars) : 1600;
    const spec = {
      targetMinChars: minChars,
      ...(Number.isFinite(targetMaxChars) && targetMaxChars >= minChars ? { targetMaxChars: Math.round(targetMaxChars) } : {}),
    };
    const sourceModules = Array.isArray(raw.modules) ? raw.modules : [];
    const seenIds = new Set<string>();
    const modules: PresetModule[] = sourceModules.map((item, index) => {
      const mod = (item && typeof item === 'object' ? item : {}) as JsonRecord;
      const targetAgent = cleanText(mod.targetAgent);
      const placement = cleanText(mod.placement);
      const cacheTier = cleanText(mod.cacheTier);
      const slot: PresetSlot = targetAgent === 'options' || targetAgent === 'critic'
        ? targetAgent
        : targetAgent === 'director' && !placement
          ? 'director'
          : placement === 'system_top' || placement === 'after_history' || placement === 'post_action'
            ? placement
            : cacheTier === 'hot'
              ? 'after_history'
              : 'before_history';
      const kind = mod.kind === 'radio' ? 'radio' : 'toggle';
      const order = Number(mod.order);
      let modId = cleanText(mod.id) || `mod_migrated_${index + 1}`;
      while (seenIds.has(modId)) {
        modId = `${cleanText(mod.id) || 'mod_migrated'}_${index + 1}_${seenIds.size}`;
      }
      seenIds.add(modId);
      const rawThinking = cleanText(mod.thinkingCheck);
      const thinkingCheck = rawThinking ? neutralizeCompanionMacros(rawThinking).slice(0, 240) : '';
      return {
        id: modId,
        name: neutralizeCompanionMacros(cleanText(mod.name)) || `迁移模块 ${index + 1}`,
        group: cleanText(mod.group) || '自定义模块',
        kind,
        ...(kind === 'radio' && cleanText(mod.radioGroup) ? { radioGroup: cleanText(mod.radioGroup) } : {}),
        enabled: mod.enabled !== false,
        slot,
        ...(targetAgent === 'director' && (slot === 'system_top' || slot === 'before_history' || slot === 'after_history' || slot === 'post_action') ? { syncToDirector: true } : {}),
        ...(thinkingCheck ? { thinkingCheck } : {}),
        order: Number.isFinite(order) ? order : (index + 1) * 10,
        content: neutralizeCompanionMacros(typeof mod.content === 'string' ? mod.content : ''),
        ...(cleanText(mod.sourceIdentifier) ? { sourceIdentifier: cleanText(mod.sourceIdentifier) } : {}),
      };
    });
    if (modules.length === 0) throw new Error(`拒绝升级 ${source}：预设没有任何模块`);
    const hasLengthModule = modules.some(
      (m) =>
        /length|篇幅|字数|target_min_chars|length_range_text/i.test(`${m.id}\n${m.name}\n${m.content}`),
    );
    if (!hasLengthModule) {
      const maxOrder = modules.reduce((acc, m) => Math.max(acc, m.order), 0);
      modules.push({
        id: seenIds.has('mod_migrated_length') ? `mod_migrated_length_${modules.length}` : 'mod_migrated_length',
        name: '篇幅控制（系统补全）',
        group: '篇幅与结构',
        kind: 'toggle',
        enabled: true,
        slot: 'post_action',
        order: maxOrder + 10,
        content: '本回正文篇幅控制：{{length_range_text}}。',
      });
    }
    doc = {
      schemaVersion: 4,
      id: cleanText(raw.id) || path.basename(source, '.preset.json'),
      name: cleanText(raw.name) || '迁移写作预设',
      description: cleanText(raw.description),
      sourceFormat: 'dreamforge',
      updatedAt: Date.now(),
      spec,
      ...(Array.isArray(raw.textRules) ? { textRules: raw.textRules as PresetDocument['textRules'] } : {}),
      modules,
    };
  }

  const normalized = normalizePresetDocument(doc);
  if (!normalized) throw new Error(`预设升级后未通过 v4 校验：${source}`);

  const temp = path.join(path.dirname(source), `.${path.basename(source)}.upgrade-${process.pid}.tmp`);
  fs.writeFileSync(temp, JSON.stringify(normalized, null, 2), 'utf8');
  fs.renameSync(temp, source);
  console.log(`✅ 已升级 ${path.relative(PROJECT_ROOT, source)} 为 Preset v4（备份：${path.relative(PROJECT_ROOT, path.join(backupDir, path.basename(source)))}）`);
  return true;
}

function main(): void {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(DATA_DIR, 'backups', `pre-v010-${stamp}`);
  fs.mkdirSync(backupDir, { recursive: true });

  let upgradedWorldPacks = 0;
  if (fs.existsSync(WORLDPACKS_DIR)) {
    const files = fs.readdirSync(WORLDPACKS_DIR).filter((file) => file.endsWith('.worldpack.sqlite')).sort();
    for (const file of files) {
      if (upgradeWorldPack(path.join(WORLDPACKS_DIR, file), backupDir)) upgradedWorldPacks += 1;
    }
  }

  let upgradedPresets = 0;
  if (fs.existsSync(PRESETS_DIR)) {
    const files = fs.readdirSync(PRESETS_DIR).filter((file) => file.endsWith('.preset.json')).sort();
    for (const file of files) {
      if (upgradePreset(path.join(PRESETS_DIR, file), backupDir)) upgradedPresets += 1;
    }
  }

  console.log(`完成：升级 WorldPack ${upgradedWorldPacks} 个，升级预设 ${upgradedPresets} 个。`);
  console.log(`备份目录：${path.relative(PROJECT_ROOT, backupDir)}`);
}

try {
  main();
} catch (error) {
  console.error('❌ 本地资产升级失败：', error);
  process.exit(1);
}
