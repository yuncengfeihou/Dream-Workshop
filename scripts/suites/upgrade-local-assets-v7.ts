import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { WORLDPACK_SCHEMA_VERSION } from '../../src/server/db/schema-version.js';
import { alignInitialStateWithMeta } from '../../src/shared/opening-state.js';
import { resolveWorldCapabilities } from '../../src/shared/world-capabilities.js';
import { lintWorldPack } from '../../src/shared/worldpack-linter.js';
import { resolveCurrentRegion } from '../../src/server/engine/context/entity-gate.js';
import type {
  LiveWorldState,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackRelation,
  WorldPackScenario,
} from '../../src/shared/types.js';

type JsonRecord = Record<string, unknown>;

interface OldOverrides {
  eraDate?: string;
  phase?: number;
  protagonist?: {
    baseAge?: number;
    age?: number;
    rankTitle?: string;
    health?: string;
    currentFocus?: string;
    meters?: Record<string, number>;
  };
  characters?: Record<string, {
    status?: '未登场' | '活跃' | '外放退场' | '已故';
    role?: string;
    attitude?: string;
    delta?: string;
    location?: string;
    region?: string;
    metrics?: Record<string, number>;
  }>;
}

export interface UpgradeV7Result {
  status: 'upgraded' | 'skipped' | 'split';
  sourcePath: string;
  outputPath?: string;
  report: string[];
}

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

function cleanNumberRecord(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k.trim()] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeOldOverrides(raw: unknown): OldOverrides | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as JsonRecord;
  const out: OldOverrides = {};
  const eraDate = cleanText(src.eraDate);
  if (eraDate) out.eraDate = eraDate;
  if (typeof src.phase === 'number' && Number.isInteger(src.phase) && src.phase >= 1 && src.phase <= 20) {
    out.phase = src.phase;
  }
  if (src.protagonist && typeof src.protagonist === 'object' && !Array.isArray(src.protagonist)) {
    const p = src.protagonist as JsonRecord;
    const prot: NonNullable<OldOverrides['protagonist']> = {};
    for (const key of ['baseAge', 'age'] as const) {
      if (typeof p[key] === 'number' && Number.isFinite(p[key] as number) && (p[key] as number) >= 0) {
        prot[key] = p[key] as number;
      }
    }
    for (const key of ['rankTitle', 'health', 'currentFocus'] as const) {
      const v = cleanText(p[key]);
      if (v) prot[key] = v;
    }
    const meters = cleanNumberRecord(p.meters);
    if (meters) prot.meters = meters;
    if (Object.keys(prot).length > 0) out.protagonist = prot;
  }
  if (src.characters && typeof src.characters === 'object' && !Array.isArray(src.characters)) {
    const chars: NonNullable<OldOverrides['characters']> = {};
    for (const [name, rawOv] of Object.entries(src.characters as Record<string, unknown>)) {
      if (!rawOv || typeof rawOv !== 'object' || Array.isArray(rawOv)) continue;
      const ov = rawOv as JsonRecord;
      const item: NonNullable<OldOverrides['characters']>[string] = {};
      if (typeof ov.status === 'string' && ['未登场', '活跃', '外放退场', '已故'].includes(ov.status)) {
        item.status = ov.status as NonNullable<NonNullable<OldOverrides['characters']>[string]['status']>;
      }
      for (const key of ['role', 'attitude', 'delta', 'location', 'region'] as const) {
        const v = cleanText(ov[key]);
        if (v) item[key] = v;
      }
      const metrics = cleanNumberRecord(ov.metrics);
      if (metrics) item.metrics = metrics;
      if (Object.keys(item).length > 0) chars[name.trim()] = item;
    }
    if (Object.keys(chars).length > 0) out.characters = chars;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function applyOldOverrides(base: LiveWorldState, meta: WorldPackMeta, overrides: OldOverrides): LiveWorldState {
  const next = alignInitialStateWithMeta(base, meta);
  if (overrides.eraDate) next.world.eraDate = overrides.eraDate;
  if (overrides.phase !== undefined) {
    next.world.phase = overrides.phase;
    next.world.phaseName = meta.phaseNames?.[overrides.phase]?.trim() || '';
  }
  const prot = overrides.protagonist;
  if (prot) {
    if (prot.baseAge !== undefined) next.protagonist.baseAge = prot.baseAge;
    if (prot.age !== undefined) next.protagonist.age = prot.age;
    else if (prot.baseAge !== undefined) next.protagonist.age = prot.baseAge;
    if (prot.rankTitle !== undefined) next.protagonist.rankTitle = prot.rankTitle;
    if (prot.health !== undefined) next.protagonist.health = prot.health;
    if (prot.currentFocus !== undefined) next.protagonist.currentFocus = prot.currentFocus;
    if (prot.meters) next.protagonist.meters = { ...(next.protagonist.meters || {}), ...prot.meters };
  }
  if (overrides.characters) {
    const characters = { ...(next.characters || {}) };
    for (const [name, ov] of Object.entries(overrides.characters)) {
      const existing = characters[name];
      const merged = existing
        ? structuredClone(existing)
        : {
            status: '活跃' as const,
            role: '',
            attitude: '',
            delta: '',
            tier: 'minor' as const,
            cse: { core: '', adaptive: '', situational: '' },
            directedStances: {},
            cseHistory: [],
          };
      if (ov.status !== undefined) merged.status = ov.status;
      if (ov.role !== undefined) merged.role = ov.role;
      if (ov.attitude !== undefined) merged.attitude = ov.attitude;
      if (ov.delta !== undefined) merged.delta = ov.delta;
      if (ov.location !== undefined) merged.location = ov.location;
      if (ov.region !== undefined) merged.region = ov.region;
      if (ov.metrics !== undefined) merged.metrics = { ...(merged.metrics || {}), ...ov.metrics };
      characters[name] = merged;
    }
    next.characters = characters;
  }
  return next;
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
    card: typeof row.card === 'string' ? row.card : '',
    content: typeof row.content === 'string' ? row.content : '',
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

function readOldOpening(row: JsonRecord): { opening: WorldPackOpening; overrides?: OldOverrides } {
  const initialWeather = cleanText(row.initial_weather);
  const opening: WorldPackOpening = {
    id: cleanText(row.id),
    scenarioId: '',
    title: cleanText(row.title),
    description: typeof row.description === 'string' ? row.description : '',
    content: typeof row.content === 'string' ? row.content : '',
    initialLocation: cleanText(row.initial_location) || undefined,
    ...(initialWeather ? { initialWeather } : {}),
  };
  const overrides = normalizeOldOverrides(parseJson(row.initial_state_overrides_json, null));
  return { opening, overrides };
}

function readKv(db: DatabaseSync, key: string): unknown {
  const row = db.prepare('SELECT value_json FROM kv_store WHERE key = ?').get(key) as
    | { value_json: string }
    | undefined;
  if (!row) throw new Error(`WorldPack 缺少 ${key}`);
  return JSON.parse(row.value_json) as unknown;
}

function defaultOutputPath(sourcePath: string): string {
  if (sourcePath.endsWith('.worldpack.sqlite')) {
    return sourcePath.replace(/\.worldpack\.sqlite$/, '.v7.worldpack.sqlite');
  }
  if (sourcePath.endsWith('.sqlite')) {
    return sourcePath.replace(/\.sqlite$/, '.v7.sqlite');
  }
  return `${sourcePath}.v7`;
}

/**
 * 一次性离线升级旧 WorldPack v6（SQLite user_version = 6）至 v7 多场景结构。
 * - 永远输出到独立新文件，绝不修改原文件；
 * - 含非空 initialStateOverrides 的包默认跳过并输出人工处理报告；
 * - 显式 splitOverrides 时按旧规则为每个开场白生成独立 Scenario。
 */
export function upgradeWorldPackV6ToV7(
  sourcePath: string,
  options?: { splitOverrides?: boolean; outputPath?: string },
): UpgradeV7Result {
  const splitOverrides = options?.splitOverrides === true;
  const report: string[] = [];
  const probe = new DatabaseSync(sourcePath, { readOnly: true });
  let version = 0;
  try {
    version = Number(probe.prepare('PRAGMA user_version').get()?.user_version || 0);
  } finally {
    probe.close();
  }
  if (version === WORLDPACK_SCHEMA_VERSION) {
    return { status: 'skipped', sourcePath, report: [`已是 v${WORLDPACK_SCHEMA_VERSION}，无需升级`] };
  }
  if (version !== 6) {
    throw new Error(`拒绝升级 ${sourcePath}：仅支持 WorldPack v6，当前为 v${version}`);
  }

  const db = new DatabaseSync(sourcePath, { readOnly: true });
  let meta: WorldPackMeta;
  let baseInitialState: LiveWorldState;
  let entities: WorldPackEntity[];
  let relations: WorldPackRelation[];
  let oldOpenings: Array<{ opening: WorldPackOpening; overrides?: OldOverrides }>;
  try {
    meta = structuredClone(readKv(db, 'meta')) as WorldPackMeta;
    baseInitialState = readKv(db, 'initial_state') as LiveWorldState;
    entities = (db.prepare('SELECT * FROM entities ORDER BY priority DESC, id ASC').all() as unknown as JsonRecord[]).map(readEntity);
    relations = (db.prepare('SELECT * FROM entity_relations ORDER BY min_phase ASC, id ASC').all() as unknown as JsonRecord[]).map(readRelation);
    oldOpenings = (db.prepare('SELECT * FROM openings ORDER BY seq ASC, id ASC').all() as unknown as JsonRecord[]).map(readOldOpening);
  } finally {
    db.close();
  }

  const overrideOpenings = oldOpenings.filter((item) => item.overrides);
  if (overrideOpenings.length > 0 && !splitOverrides) {
    report.push(`跳过 ${sourcePath}：检测到 ${overrideOpenings.length} 条含 initialStateOverrides 的开场白，默认不静默丢弃差异。`);
    for (const item of overrideOpenings) {
      report.push(`  - 开场白「${item.opening.title}」(${item.opening.id}) 含覆盖字段：${describeOverrides(item.overrides!)}`);
    }
    report.push('如需按旧规则拆分为独立 Scenario，请追加 --split-overrides 参数并检查输出新文件。');
    return { status: 'skipped', sourcePath, report };
  }

  const scenarios: WorldPackScenario[] = [];
  const openings: WorldPackOpening[] = [];
  if (overrideOpenings.length === 0) {
    const scenarioId = 'scenario_default';
    scenarios.push({
      id: scenarioId,
      title: '默认开局',
      description: '标准开局场景',
      initialState: baseInitialState,
    });
    for (const item of oldOpenings) openings.push({ ...item.opening, scenarioId });
  } else {
    const scenarioByState = new Map<string, WorldPackScenario>();
    const usedScenarioIds = new Set<string>();
    const allocateUniqueScenarioId = (baseId: string): string => {
      const normalized = baseId.replace(/[^a-zA-Z0-9_\-]/g, '_').replace(/_+/g, '_') || 'scenario_split';
      if (!usedScenarioIds.has(normalized)) {
        usedScenarioIds.add(normalized);
        return normalized;
      }
      let seq = 2;
      while (usedScenarioIds.has(`${normalized}_${seq}`)) seq += 1;
      const unique = `${normalized}_${seq}`;
      usedScenarioIds.add(unique);
      return unique;
    };
    const alignedBase = alignInitialStateWithMeta(baseInitialState, meta);
    for (const item of oldOpenings) {
      const effectiveState = item.overrides
        ? applyOldOverrides(baseInitialState, meta, item.overrides)
        : structuredClone(alignedBase);
      const stateKey = JSON.stringify(effectiveState);
      let scenario = scenarioByState.get(stateKey);
      if (!scenario) {
        const scenarioId = allocateUniqueScenarioId(
          item.overrides ? `scenario_${item.opening.id}` : 'scenario_default',
        );
        const scenarioState = structuredClone(effectiveState);
        if (item.overrides) {
          if (item.opening.initialLocation) {
            scenarioState.world.location = item.opening.initialLocation;
            if (resolveWorldCapabilities(meta).regions) {
              const resolvedRegion = resolveCurrentRegion(
                item.opening.initialLocation,
                meta,
                entities,
                scenarioState.worldEntities,
              );
              if (resolvedRegion) {
                scenarioState.world.region = resolvedRegion;
              }
            }
          }
          if (item.opening.initialWeather) {
            scenarioState.world.weather = item.opening.initialWeather;
          }
        }
        scenario = {
          id: scenarioId,
          title: item.overrides ? item.opening.title : '默认开局',
          description: item.overrides ? `由旧开场白「${item.opening.title}」覆盖规则拆分的独立开局场景` : '标准开局场景',
          initialState: scenarioState,
        };
        scenarioByState.set(stateKey, scenario);
        scenarios.push(scenario);
      }
      openings.push({ ...item.opening, scenarioId: scenario.id });
    }
    report.push(`已按 --split-overrides 拆分为 ${scenarios.length} 个独立 Scenario：`);
    for (const sc of scenarios) {
      report.push(`  - ${sc.id}（${sc.title}）`);
    }
  }

  const nextMeta: WorldPackMeta = { ...meta, schemaVersion: WORLDPACK_SCHEMA_VERSION };
  const lintReport = lintWorldPack({ meta: nextMeta, scenarios, entities, relations, openings });
  if (!lintReport.ok) {
    throw new Error(
      `升级后未通过 26 项体检 (${sourcePath})：${lintReport.errors.map((e) => `[${e.code}] ${e.message}`).join('；')}`,
    );
  }
  if (lintReport.warnings.length > 0) {
    report.push(`体检通过但有 ${lintReport.warnings.length} 条警告：`);
    for (const w of lintReport.warnings) report.push(`  - [${w.code}] ${w.message}`);
  }

  const outputPath = options?.outputPath || defaultOutputPath(sourcePath);
  if (path.resolve(outputPath) === path.resolve(sourcePath)) {
    throw new Error(`拒绝覆盖原文件：输出路径与输入路径相同（${outputPath}）`);
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(`${outputPath}${suffix}`, { force: true });
  }
  const store = new WorldPackStore(outputPath);
  try {
    store.writeBundle({ meta: nextMeta, scenarios, openings, entities, relations });
  } finally {
    store.close();
  }
  report.push(`已输出升级后的新文件：${outputPath}`);
  return {
    status: overrideOpenings.length > 0 ? 'split' : 'upgraded',
    sourcePath,
    outputPath,
    report,
  };
}

function describeOverrides(ov: OldOverrides): string {
  const parts: string[] = [];
  if (ov.eraDate) parts.push(`eraDate=${ov.eraDate}`);
  if (ov.phase !== undefined) parts.push(`phase=${ov.phase}`);
  if (ov.protagonist) parts.push(`protagonist(${Object.keys(ov.protagonist).join(',')})`);
  if (ov.characters) parts.push(`characters(${Object.keys(ov.characters).join(',')})`);
  return parts.join('；');
}

function main(): void {
  const args = process.argv.slice(2);
  const splitOverrides = args.includes('--split-overrides');
  const outIndex = args.indexOf('--out');
  const outValueIndex = outIndex >= 0 ? outIndex + 1 : -1;
  if (outIndex >= 0) {
    const candidate = args[outValueIndex];
    if (!candidate || candidate.startsWith('--')) {
      console.error('参数错误：--out 后必须提供独立的新文件路径');
      process.exit(1);
    }
  }
  const explicitOut = outValueIndex >= 0 ? args[outValueIndex] : undefined;
  const files = args.filter((arg, index) => !arg.startsWith('--') && index !== outValueIndex);
  if (files.length === 0) {
    console.error('用法：upgrade-local-assets-v7 <worldpack.sqlite> [--split-overrides] [--out <new-file.sqlite>]');
    process.exit(1);
  }
  if (files.length > 1 && explicitOut) {
    console.error('参数错误：一次传入多个输入文件时不能使用单一 --out <new-file.sqlite>');
    process.exit(1);
  }
  let skipped = 0;
  for (const file of files) {
    const result = upgradeWorldPackV6ToV7(file, {
      splitOverrides,
      outputPath: files.length === 1 ? explicitOut : undefined,
    });
    console.log(`\n[${result.status}] ${result.sourcePath}`);
    for (const line of result.report) console.log(line);
    if (result.status === 'skipped') skipped += 1;
  }
  console.log(`\n完成：共处理 ${files.length} 个文件，跳过 ${skipped} 个。`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error('❌ v7 离线升级失败：', error);
    process.exit(1);
  }
}
