/**
 * HYPNO·LINK 应用插件专项自动化回归（纯逻辑、预算裁剪、隔离服务端全生命周期、异步心声附件、静态契约）。
 * 全程使用隔离临时目录与本地 Mock LLM，零真实存档写入、零收费模型消耗。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  LiveWorldState, SaveMeta, TurnRecord, WorldPackMeta, WorldPackOpening,
} from '../../src/shared/types.js';
import type { EngineLifecycleEvent, TurnAttachmentRecord } from '../../src/shared/plugin-types.js';
import { createAppContext } from '../../src/server/index.js';
import { getEngineConfig, invalidateEngineConfigCache } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { AftermathQueueManager } from '../../src/server/engine/aftermath-queue.js';
import { SaveMutationCoordinator } from '../../src/server/engine/orchestrator.js';
import { PresetEngine } from '../../src/server/preset/preset-engine.js';

const SUITE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SUITE_DIR, '..', '..');
const PLUGIN_ID = 'hypno-link';
const PLUGIN_SRC = path.join(PROJECT_ROOT, 'plugins', PLUGIN_ID);

interface Effect { id: string; spellId: string; spellDisplay: string; detail: string; round: number; attachedCommand: string; }
interface Slot { id?: string; name: string; activeEffects: Effect[]; frozen: boolean; lastOutcome: Record<string, unknown> | null; partial?: boolean; }
interface Session {
  schemaVersion: number; round: number; target: string; holder: string; primarySlot: Slot;
  multiTargets: Slot[]; groupState: Slot & { partial: boolean };
  imprints: Array<{ id: string; round: number; targetName: string; spellId: string; spellDisplay: string; detail: string }>;
  introPending: boolean; introNote: string; hijackState: { active: boolean; round: number | null; note: string }; lastCastSummary: string;
}
interface RuleItem { id: string; text: string; enabled: boolean; }
interface Config { customWorld: string; customMedium: string; triggers: RuleItem[]; rewrites: RuleItem[]; nsfw: boolean; explicit: boolean; heavy: boolean; heavyNoticeAck: boolean; heavyOpts: Record<string, boolean>; }
interface Settings { defaultSuccessRate: number; defaultFailMode: string; wakeSure: boolean; postRule: string; worldId: string; skin: string; skinFollowWorld: boolean; body: string; antiOocGuard: boolean; extractHeart: boolean; heartEndpoint: string; chatBanner: boolean; audioEnabled: boolean; audioVolume: number; hapticEnabled: boolean; }
interface Compiled {
  pluginStateOps: Array<Record<string, unknown>>;
  extensionContext: { title: string; content: string } | null;
  extensionBadge: { text: string; tone?: string } | null;
  fallbackActionText: string;
  budgetReport: { extChars: number; stateChars: number; rulesChars: number; suggestionsChars: number; totalChars: number; truncatedTriggerCount: number; truncatedRewriteCount: number };
}
interface RulesApi {
  MAX_EXTRA_TARGETS: number; MAX_IMPRINTS: number;
  createEmptySessionState(): Session; normalizeSessionState(raw: unknown): Session;
  effectiveRateFor(spellId: string, frozen: boolean, baseRate: number, wakeSure: boolean): number;
  pickFailureOutcome(roll: number, rate: number, failMode: string): string;
  rollCastResult(params: Record<string, unknown>): { ok: boolean; rate: number; roll: number; spellDisplay: string; failMode: string | null };
  applyOutcomeToSession(session: Session, cast: Record<string, unknown>): Session;
  clearTargetSlot(session: Session, slotId: string, effectId: string): Session;
  clearAllSlots(session: Session): Session;
  renderMediumTemplate(worldId: string, config: unknown): string;
  compileTurnPayload(input: Record<string, unknown>): Compiled;
  sanitizeConfig(raw: unknown): Config; mergeConfigPatch(current: unknown, patch: unknown): Config;
  sanitizeSettings(raw: unknown): Settings;
}

const rules = (await import(new URL('../../plugins/hypno-link/shared/rules.mjs', import.meta.url).href)) as unknown as RulesApi;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 6000, label = 'waitFor'): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await sleep(40);
  }
  throw new Error(label + ' 超时（' + timeoutMs + 'ms）');
}

function mkSlot(name: string, id?: string): Slot {
  return { ...(id ? { id } : {}), name, activeEffects: [], frozen: false, lastOutcome: null };
}
function castOf(over: Record<string, unknown>): Record<string, unknown> {
  return { spellId: 'obey', ok: true, roll: 10, rate: 100, failMode: null, targetSlotId: 'primary', targetName: '甲', mindLayer: 'auto', ...over };
}
function activeSession(): Session {
  let s = rules.createEmptySessionState();
  s = rules.applyOutcomeToSession(s, castOf({ spellId: 'trigger', rate: 80, roll: 10, attachedCommand: '听到铃声就放松' }));
  s = rules.applyOutcomeToSession(s, castOf({ spellId: 'rewrite', rate: 80, roll: 12 }));
  return s;
}

function pureLogicTests(): void {
  let s = rules.createEmptySessionState();
  assert.equal(s.round, 0);
  assert.equal(rules.effectiveRateFor('wake', false, 30, true), 100);
  assert.equal(rules.effectiveRateFor('freeze', true, 30, true), 100);
  assert.equal(rules.effectiveRateFor('obey', false, 30, true), 30);
  assert.equal(rules.effectiveRateFor('wake', false, 30, false), 30);
  assert.equal(rules.pickFailureOutcome(30, 0, 'auto'), 'weird');
  assert.equal(rules.pickFailureOutcome(60, 0, 'auto'), 'unknown');
  assert.equal(rules.pickFailureOutcome(88, 0, 'auto'), 'caught');
  assert.equal(rules.pickFailureOutcome(89, 0, 'auto'), 'backfire');
  assert.equal(rules.pickFailureOutcome(1, 99, 'backfire'), 'backfire');
  const freezeRoll = rules.rollCastResult({ spellId: 'freeze', targetSlotFrozen: false, baseRate: 30, wakeSure: true, fixedRoll: 99 });
  assert.equal(freezeRoll.ok, false);
  assert.equal(freezeRoll.roll, 99);
  const unfreezeRoll = rules.rollCastResult({ spellId: 'freeze', targetSlotFrozen: true, baseRate: 30, wakeSure: true, fixedRoll: 1 });
  assert.equal(unfreezeRoll.ok, true);
  assert.equal(unfreezeRoll.spellDisplay, '解除时停');
  const groupRolls = rules.rollCastResult({ spellId: 'obey', baseRate: 50, wakeSure: true, fixedRolls: [10, 90], rollIndex: 1 });
  assert.equal(groupRolls.roll, 90);
  assert.equal(groupRolls.ok, false);

  s = rules.applyOutcomeToSession(s, castOf({ spellId: 'freeze' }));
  assert.equal(s.primarySlot.frozen, true);
  s = rules.applyOutcomeToSession(s, castOf({ spellId: 'freeze' }));
  assert.equal(s.primarySlot.frozen, false);
  assert.equal(s.primarySlot.activeEffects.some((e) => e.id === 'freeze'), false);
  assert.equal(s.imprints.at(-1)?.spellDisplay, '解除时停');

  s = rules.applyOutcomeToSession(rules.createEmptySessionState(), castOf({ spellId: 'obey', targetName: '乙' }));
  s = rules.applyOutcomeToSession(s, castOf({ spellId: 'wake', targetName: '乙' }));
  assert.equal(s.primarySlot.activeEffects.length, 0);
  assert.equal(s.primarySlot.frozen, false);

  let g = rules.createEmptySessionState();
  g.primarySlot = mkSlot('甲');
  g.multiTargets = [mkSlot('乙', 'mt_1')];
  g.hijackState = { active: true, round: 0, note: '反抗' };
  g = rules.applyOutcomeToSession(g, castOf({ spellId: 'freeze', targetSlotId: 'all', targetName: '全体' }));
  assert.equal(g.groupState.frozen, true);
  g = rules.applyOutcomeToSession(g, castOf({ spellId: 'freeze', targetSlotId: 'mt_1', targetName: '乙' }));
  assert.equal(g.multiTargets[0].frozen, true);
  g = rules.applyOutcomeToSession(g, castOf({ spellId: 'freeze', targetSlotId: 'all', targetName: '全体' }));
  assert.equal(g.groupState.frozen, false);
  assert.equal(g.multiTargets[0].frozen, false);
  g = rules.applyOutcomeToSession(g, castOf({ spellId: 'obey', targetSlotId: 'primary', targetName: '甲' }));
  g = rules.applyOutcomeToSession(g, castOf({ spellId: 'obey', targetSlotId: 'mt_1', targetName: '乙' }));
  g = rules.applyOutcomeToSession(g, castOf({ spellId: 'wake', targetSlotId: 'all', targetName: '全体' }));
  assert.equal(g.primarySlot.activeEffects.length, 0);
  assert.equal(g.multiTargets[0].activeEffects.length, 0);
  assert.equal(g.groupState.activeEffects.length, 0);
  assert.equal(g.hijackState.active, false);

  s = rules.applyOutcomeToSession(rules.createEmptySessionState(), castOf({ spellId: 'trigger' }));
  const beforeFx = JSON.stringify(s.primarySlot.activeEffects);
  const roundBefore = s.round;
  s = rules.applyOutcomeToSession(s, castOf({ spellId: 'amnesia' }));
  assert.equal(JSON.stringify(s.primarySlot.activeEffects), beforeFx);
  assert.equal(s.round, roundBefore + 1);
  assert.equal(s.imprints.at(-1)?.spellDisplay, '记忆消除');
  assert.equal(s.imprints.at(-1)?.targetName, '甲');

  s = rules.applyOutcomeToSession(rules.createEmptySessionState(), castOf({ spellId: 'ignore' }));
  s = rules.applyOutcomeToSession(s, castOf({ spellId: 'ignore', ignoreMode: 'expose', exposeTarget: '乙' }));
  assert.equal(s.primarySlot.activeEffects.filter((e) => e.id === 'ignore').length, 1);
  assert.equal(s.primarySlot.activeEffects.filter((e) => e.id === 'expose').length, 1);
  assert.equal(s.primarySlot.activeEffects.find((e) => e.id === 'expose')?.spellDisplay, '定向暴露');
  assert.ok(s.primarySlot.activeEffects.find((e) => e.id === 'expose')?.detail.includes('乙'));
  const exposeRoll = rules.rollCastResult({ spellId: 'ignore', ignoreMode: 'expose', baseRate: 100, wakeSure: true, fixedRoll: 1 });
  assert.equal(exposeRoll.spellDisplay, '定向暴露', 'rollCastResult 遇到 ignoreMode=expose 必须返回定向暴露');
  s = rules.applyOutcomeToSession(s, castOf({ spellId: 'ignore', ignoreMode: 'expose', exposeTarget: '丙' }));
  assert.equal(s.primarySlot.activeEffects.filter((e) => e.id === 'expose').length, 1);
  assert.equal(s.primarySlot.activeEffects.filter((e) => e.id === 'ignore').length, 1);
  assert.ok(s.primarySlot.activeEffects.find((e) => e.id === 'expose')?.detail.includes('丙'));

  s = rules.applyOutcomeToSession(rules.createEmptySessionState(), castOf({ spellId: 'sensitize', targetName: '甲' }));
  const fxBefore = JSON.stringify(s.primarySlot.activeEffects);
  s = rules.applyOutcomeToSession(s, castOf({ spellId: 'freeze', ok: false, failMode: 'backfire', targetName: '甲' }));
  assert.equal(JSON.stringify(s.primarySlot.activeEffects), fxBefore);
  assert.equal(s.primarySlot.frozen, false);
  assert.equal(s.primarySlot.lastOutcome?.ok, false);
  assert.equal(s.primarySlot.lastOutcome?.failMode, 'backfire');

  let each = rules.createEmptySessionState();
  each.primarySlot = mkSlot('甲');
  each.multiTargets = [mkSlot('乙', 'mt_1')];
  const memberResults = [
    { slotId: 'primary', name: '甲', ok: true, roll: 10, rate: 80, failMode: null, spellDisplay: '服从' },
    { slotId: 'mt_1', name: '乙', ok: false, roll: 95, rate: 40, failMode: 'backfire', spellDisplay: '服从' },
  ];
  each = rules.applyOutcomeToSession(each, {
    spellId: 'obey', targetSlotId: 'all', groupRollMode: 'each', memberResults,
    targetName: '全体', ok: true, roll: 10, rate: 80, failMode: null, spellDisplay: '服从',
  });
  assert.equal(each.groupState.partial, true);
  assert.equal(each.primarySlot.activeEffects.some((e) => e.id === 'obey'), true);
  assert.equal(each.multiTargets[0].activeEffects.length, 0);
  assert.equal(each.round, 1);

  const many = rules.createEmptySessionState();
  many.multiTargets = Array.from({ length: 6 }, (_, i) => mkSlot('T' + i, 'mt_' + (i + 1)));
  assert.equal(rules.normalizeSessionState(many).multiTargets.length, 4);
  assert.equal(rules.MAX_EXTRA_TARGETS, 4);

  let imp = rules.createEmptySessionState();
  for (let i = 0; i < 35; i += 1) imp = rules.applyOutcomeToSession(imp, castOf({ spellId: 'obey', targetName: '甲' + i }));
  assert.equal(imp.imprints.length, 30);
  assert.equal(rules.MAX_IMPRINTS, 30);
  const settings = rules.sanitizeSettings(null);
  const config = rules.sanitizeConfig(null);
  const impCompiled = rules.compileTurnPayload({ session: imp, settings, config });
  const statePrompt = String((impCompiled.pluginStateOps.find((o) => o.stateKey === '01_state') as Record<string, unknown>).promptText || '');
  assert.ok(statePrompt.includes('甲34') && statePrompt.includes('甲32'));
  assert.equal(statePrompt.includes('甲31'), false);
  let cappedGroup = rules.createEmptySessionState();
  for (let i = 0; i < 31; i += 1) {
    cappedGroup = rules.applyOutcomeToSession(cappedGroup, castOf({ spellId: 'obey', targetName: '甲' }));
  }
  cappedGroup.primarySlot.name = '甲';
  cappedGroup.multiTargets = [{ id: 'mt_1', name: '乙', activeEffects: [], frozen: false, lastOutcome: null }];
  cappedGroup = rules.applyOutcomeToSession(cappedGroup, {
    spellId: 'obey', targetSlotId: 'all', groupRollMode: 'each', roll: 10, rate: 100,
    memberResults: [
      { slotId: 'primary', name: '甲', ok: true, roll: 1, rate: 100, failMode: null, spellDisplay: '服从' },
      { slotId: 'mt_1', name: '乙', ok: true, roll: 2, rate: 100, failMode: null, spellDisplay: '服从' },
    ],
  });
  assert.equal(cappedGroup.imprints.length, 30);
  assert.equal(new Set(cappedGroup.imprints.map((it) => it.id)).size, 30, '满 30 条时群体同术式档案 ID 仍须唯一');
  const clearedOne = rules.clearTargetSlot(rules.applyOutcomeToSession(rules.createEmptySessionState(), castOf({ spellId: 'freeze' })), 'primary', 'freeze');
  assert.equal(clearedOne.primarySlot.frozen, false);
  console.log('✅ R1-A 纯逻辑：8 术式/阈值/群体/上限/轮次/快照断言通过');
}

function budgetTests(): void {
  const settings = rules.sanitizeSettings(null);
  const bigPatch = {
    triggers: Array.from({ length: 120 }, (_, i) => ({ id: 'tr_b' + i, text: '触发规则' + i + '-' + '长'.repeat(60), enabled: true })),
    rewrites: Array.from({ length: 120 }, (_, i) => ({ id: 'rw_b' + i, text: '改写规则' + i + '-' + '长'.repeat(60), enabled: true })),
  };
  const bigConfig = rules.mergeConfigPatch(rules.sanitizeConfig(null), bigPatch);
  assert.equal(bigConfig.triggers.length, 120);
  assert.equal(bigConfig.rewrites.length, 120);
  let s = activeSession();
  s.introPending = true;
  s.introNote = '引入备注'.repeat(20);
  const cast = castOf({ spellId: 'trigger', targetName: '甲'.repeat(30), attachedCommand: '命令'.repeat(90), mindLayer: 'blind' });
  s = rules.applyOutcomeToSession(s, cast);
  const compiled = rules.compileTurnPayload({ session: s, settings, config: bigConfig, cast });
  const opOf = (key: string) => compiled.pluginStateOps.find((o) => o.stateKey === key) as Record<string, unknown>;
  assert.ok(String(compiled.extensionContext?.content || '').length <= 1800);
  assert.ok(String(opOf('01_state').promptText || '').length <= 1600);
  assert.ok(String(opOf('02_rules').promptText || '').length <= 1400);
  assert.ok(String(opOf('03_suggestions').promptText || '').length <= 800);
  assert.ok(compiled.budgetReport.totalChars <= 5600);
  assert.equal(compiled.budgetReport.extChars, String(compiled.extensionContext?.content || '').length);
  assert.equal(compiled.budgetReport.stateChars, String(opOf('01_state').promptText || '').length);
  assert.equal(compiled.budgetReport.rulesChars, String(opOf('02_rules').promptText || '').length);
  assert.equal(compiled.budgetReport.suggestionsChars, String(opOf('03_suggestions').promptText || '').length);
  assert.ok(compiled.budgetReport.truncatedTriggerCount > 0, '超长触发词应被预算截断');
  assert.ok(compiled.budgetReport.truncatedRewriteCount > 0, '超长改写应被预算截断');
  assert.ok(String(opOf('03_suggestions').promptText || '').includes('条规则因预算未展开'));
  const idleSession = rules.clearAllSlots(activeSession());
  const idle = rules.compileTurnPayload({ session: idleSession, settings, config: bigConfig });
  const idleOps = idle.pluginStateOps;
  assert.equal(idleOps.find((o) => o.stateKey === '01_state')?.promptText, '');
  assert.equal(idleOps.find((o) => o.stateKey === '02_rules')?.op, 'remove');
  assert.equal(idleOps.find((o) => o.stateKey === '03_suggestions')?.op, 'remove');
  assert.equal(idle.budgetReport.totalChars, 0);
  const introSession = rules.normalizeSessionState({ ...rules.createEmptySessionState(), introPending: true, introNote: '待发动' });
  const introCompiled = rules.compileTurnPayload({ session: introSession, settings, config: bigConfig });
  assert.equal(introCompiled.pluginStateOps.find((o) => o.stateKey === '02_rules')?.op, 'set');
  assert.equal(introCompiled.pluginStateOps.find((o) => o.stateKey === '03_suggestions')?.op, 'remove');
  assert.ok(String(introCompiled.pluginStateOps.find((o) => o.stateKey === '01_state')?.promptText || '').includes('待发动'));
  const triggerOnlySession = rules.applyOutcomeToSession(rules.createEmptySessionState(), castOf({ spellId: 'trigger' }));
  const allDisabledConfig = rules.mergeConfigPatch(rules.sanitizeConfig(null), {
    triggers: [{ id: 'tr_off1', text: '已停用触发词', enabled: false }],
  });
  const emptySugCompiled = rules.compileTurnPayload({ session: triggerOnlySession, settings, config: allDisabledConfig });
  assert.equal(
    emptySugCompiled.pluginStateOps.find((o) => o.stateKey === '03_suggestions')?.op,
    'remove',
    'trigger 生效但无任何启用触发词时不得注入空标题，必须 remove 03_suggestions',
  );
  assert.ok(rules.renderMediumTemplate('custom', bigConfig).includes('自定义世界观'));
  const baseConfig = rules.sanitizeConfig(null);
  assert.throws(() => rules.mergeConfigPatch(baseConfig, { bad: 1 }), /未知配置字段/);
  assert.throws(() => rules.mergeConfigPatch(baseConfig, { triggers: Array.from({ length: 201 }, (_, i) => ({ text: 'x' + i })) }), /200/);
  assert.throws(() => rules.mergeConfigPatch(baseConfig, { rewrites: [{ text: 'x'.repeat(201) }] }), /200/);
  console.log('✅ R1-B 预算裁剪与空闲 0 字节 / remove 断言通过');
}

function staticContractTests(): void {
  for (const rel of ['client.mjs', 'client/audio-canvas.mjs', 'client/ui-render.mjs']) {
    const src = fs.readFileSync(path.join(PLUGIN_SRC, rel), 'utf8');
    assert.equal(/\bimport\s+(?:[^'"\n]*?\s+from\s+)?['"]\.\.?\//.test(src), false, rel + ' 不得包含相对静态 import');
  }
  for (const id of ['modern', 'ancient', 'fantasy', 'cyber']) {
    const raw = fs.readFileSync(path.join(PLUGIN_SRC, 'assets', 'skins', id + '.json'), 'utf8');
    const obj = JSON.parse(raw) as { id: string; canvasPreset: string; vars: Record<string, string>; badgeSvg: string };
    assert.equal(obj.id, id);
    assert.ok(['rings', 'mirror', 'pendulum', 'matrix'].includes(obj.canvasPreset), id + ' canvasPreset 非法');
    assert.equal(/<script|https?:\/\//i.test(raw), false, id + ' 皮肤不得含脚本或外链');
    for (const key of ['id', 'name', 'badge', 'canvasPreset', 'vars', 'badgeSvg']) {
      assert.ok(key in (obj as unknown as Record<string, unknown>), id + ' 缺少字段 ' + key);
    }
  }
  console.log('✅ R1-C 前端静态红线与 4 套皮肤 JSON 断言通过');
}

function makeMeta(): WorldPackMeta {
  return {
    schemaVersion: 7, protagonistMode: 'customizable', id: 'wp_hypno_suite', title: 'HYPNO 回归通用世界', description: '通用现代题材',
    author: 'HypnoTester', workKind: 'original', protagonistName: '沈砚',
    calendarConfig: { daysPerYear: 365, benchmarks: [{ name: '陆青', baseAge: 24 }], generationMilestones: [] },
    meters: [{ key: 'points', label: '积分', min: 0, max: 100, allowChroniclerDecrease: false }],
    buckets: [{ key: 'plot', label: '线索账本', isPlotLedger: true }],
    capabilities: { storyPhases: true, regions: true, entityMetrics: { protagonist: true } },
    regions: [{ id: 'r_city', name: '旧城区' }], explicitSkills: [], narrativeGuidance: {},
    phaseNames: { 1: '阶段一', 2: '阶段二' }, sceneChoicesByPhase: {}, guardrailRules: [],
  };
}
function makeInitialState(): LiveWorldState {
  return {
    world: { phase: 1, phaseName: '阶段一', scriptState: '探索', eraDate: '新历元年一月初一', elapsedDays: 0, elapsedYears: 0, location: '旧城区', weather: '晴' },
    protagonist: { name: '沈砚', baseAge: 22, age: 22, meters: { points: 10 }, currentFocus: '核对线索' },
    characters: {
      陆青: { tier: 'core', role: '同伴', attitude: '信任', delta: '同城', status: '活跃', location: '旧城区', cse: { core: '外冷内热', adaptive: '谨慎', situational: '观察中' }, directedStances: {}, cseHistory: [] },
      周远: { tier: 'minor', role: '路人', attitude: '警惕', delta: '已故', status: '已故', location: '旧城区', cse: { core: '固执', adaptive: '多疑', situational: '回避' }, directedStances: {}, cseHistory: [] },
    },
    tombstones: [], buckets: { plot: {} }, worldEntities: {}, modules: {}, directiveStates: {}, openLoops: [], historyDeviations: [], epistemicFacts: [],
  };
}
const OPENING: WorldPackOpening = { scenarioId: 'scenario_default',
  id: 'op_hypno_1', title: '夜雨初遇', description: '序幕', content: '〔新历元年 · 旧城区 · 晴〕沈砚在街角停下脚步。', initialLocation: '旧城区',
};
interface TestEnv {
  root: string; savesDir: string; worldPacksDir: string; presetsDir: string; assetsDir: string; tmpDir: string;
  pluginsDir: string; pluginDataDir: string; ctx: ReturnType<typeof createAppContext>;
  queue: AftermathQueueManager; meta: WorldPackMeta; initState: LiveWorldState; presetId: string;
  cleanup(): Promise<void>;
}
async function makeEnv(): Promise<TestEnv> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'df-hypno-'));
  const savesDir = path.join(root, 'saves');
  const worldPacksDir = path.join(root, 'worldpacks');
  const presetsDir = path.join(root, 'presets');
  const assetsDir = path.join(root, 'assets');
  const tmpDir = path.join(root, 'tmp');
  const pluginsDir = path.join(root, 'plugins');
  const pluginDataDir = path.join(root, 'plugin-data');
  for (const dir of [savesDir, worldPacksDir, presetsDir, assetsDir, tmpDir, pluginsDir, pluginDataDir]) fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(PLUGIN_SRC, path.join(pluginsDir, PLUGIN_ID), { recursive: true });
  const meta = makeMeta();
  const initState = makeInitialState();
  const wp = new WorldPackStore(path.join(worldPacksDir, meta.id + '.worldpack.sqlite'));
  wp.writeBundle({ meta, scenarios: [{ id: 'scenario_default', title: '默认开局', initialState: initState }], entities: [], relations: [], openings: [OPENING] });
  wp.close();
  const preset = new PresetEngine(presetsDir).ensureDefaultPreset();
  const queue = new AftermathQueueManager();
  const coordinator = new SaveMutationCoordinator();
  const ctx = createAppContext({
    savesDir, worldPacksDir, presetsDir, assetsDir, tmpDir, pluginsDir, pluginDataDir,
    pluginsRegistryPath: path.join(pluginDataDir, '_registry.json'), personasPath: path.join(root, 'personas.json'),
    pluginRuntimeMode: 'in_process', aftermathQueue: queue, coordinator, skipProcessHooks: true,
  });
  const cleanup = async (): Promise<void> => {
    try { await ctx.closeAll(); } catch (err) { console.warn('[verify-hypno-link] closeAll 失败', err); }
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 }); } catch (err) { console.warn('[verify-hypno-link] 清理临时目录失败', err); }
  };
  return { root, savesDir, worldPacksDir, presetsDir, assetsDir, tmpDir, pluginsDir, pluginDataDir, ctx, queue, meta, initState, presetId: preset.id, cleanup };
}

function seedSave(env: TestEnv, saveId: string): { storePath: string; rootTurn: TurnRecord } {
  const storePath = path.join(env.savesDir, saveId + '.sqlite');
  const store = new SaveStore(storePath);
  try {
    const { rootTurn } = store.initNewSave({
      id: saveId, title: 'HYPNO回归档', worldPackId: env.meta.id, presetId: env.presetId,
      openingId: OPENING.id, openingProse: OPENING.content, initialState: env.initState,
    });
    return { storePath, rootTurn };
  } finally { store.close(); }
}
function metaOf(env: TestEnv, saveId: string): SaveMeta {
  const st = new SaveStore(path.join(env.savesDir, saveId + '.sqlite'));
  try { return st.getMeta(); } finally { st.close(); }
}
async function jsonReq(env: TestEnv, method: string, url: string, body?: unknown): Promise<Response> {
  return env.ctx.app.request(url, { method, headers: { 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
}
async function action(env: TestEnv, name: string, args: Record<string, unknown> = {}): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await jsonReq(env, 'POST', '/api/plugins/' + PLUGIN_ID + '/actions/' + name, args);
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}
async function actionOk(env: TestEnv, name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const r = await action(env, name, args);
  assert.equal(r.status, 200, name + ' 应 200：' + JSON.stringify(r.json));
  assert.equal(r.json.ok, true);
  return r.json.result as Record<string, unknown>;
}
async function statesOf(env: TestEnv, saveId: string): Promise<Array<Record<string, unknown>>> {
  const res = await env.ctx.app.request('/api/saves/' + saveId + '/plugin-states?pluginId=' + PLUGIN_ID);
  assert.equal(res.status, 200, 'plugin-states 应 200');
  return ((await res.json()) as { states: Array<Record<string, unknown>> }).states;
}
async function attachmentsOf(env: TestEnv, saveId: string, turnId?: string): Promise<TurnAttachmentRecord[]> {
  const res = await env.ctx.app.request('/api/saves/' + saveId + '/attachments?pluginId=' + PLUGIN_ID + (turnId ? '&turnId=' + turnId : ''));
  assert.equal(res.status, 200, 'attachments 应 200');
  return ((await res.json()) as { attachments: TurnAttachmentRecord[] }).attachments;
}
async function streamTurn(env: TestEnv, saveId: string, body: Record<string, unknown>): Promise<{ status: number; text: string }> {
  const res = await jsonReq(env, 'POST', '/api/saves/' + saveId + '/turns/stream', body);
  return { status: res.status, text: await res.text() };
}
function sseResponse(text: string): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(enc.encode('event: content_block_delta\ndata: ' + JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text } }) + '\n\n'));
      controller.enqueue(enc.encode('event: message_stop\ndata: ' + JSON.stringify({ type: 'message_stop' }) + '\n\n'));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
function anthropicText(text: string): Response {
  return new Response(JSON.stringify({ content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
}
function logicPass3(): Response {
  return anthropicText(JSON.stringify({ floorMemory: { summary: '主角继续核对线索并记录结果。' }, events: [] }));
}
let heartResponder: () => Promise<Response> = () => Promise.resolve(anthropicText('此刻只想沉溺在这份安心之中。'));
let mockFetch: typeof fetch = () => Promise.resolve(new Response('{}', { status: 200 }));
const LLM_KEYS = ['WRITER_API_KEY', 'WRITER_BASE_URL', 'WRITER_MODEL', 'LOGIC_API_KEY', 'LOGIC_BASE_URL', 'LOGIC_MODEL', 'FAST_REWRITE_API_KEY', 'FAST_REWRITE_BASE_URL', 'FAST_REWRITE_MODEL', 'ROUTER_PROVIDER', 'QUERY_REWRITE_MODE'] as const;
let restoreMock: () => void = () => undefined;
function installMockLlm(): void {
  const prevEnv = new Map<string, string | undefined>();
  for (const key of LLM_KEYS) prevEnv.set(key, process.env[key]);
  const prevFetch = globalThis.fetch;
  Object.assign(process.env, {
    WRITER_API_KEY: 'test-writer-key', WRITER_BASE_URL: 'https://writer.invalid/v1/messages', WRITER_MODEL: 'test-writer',
    LOGIC_API_KEY: 'test-logic-key', LOGIC_BASE_URL: 'https://logic.invalid/v1/messages', LOGIC_MODEL: 'test-logic',
    FAST_REWRITE_API_KEY: 'test-rewrite-key', FAST_REWRITE_BASE_URL: 'https://fastrewrite.invalid/v1/messages', FAST_REWRITE_MODEL: 'test-rewrite',
    ROUTER_PROVIDER: 'local_graph_fts', QUERY_REWRITE_MODE: 'off',
  });
  invalidateEngineConfigCache();
  const cfg = getEngineConfig();
  cfg.retrieval.routerProvider = 'local_graph_fts';
  cfg.retrieval.queryRewriteMode = 'off';
  cfg.writer = { ...cfg.writer, apiKey: 'test-writer-key', baseUrl: 'https://writer.invalid/v1/messages', model: 'test-writer', protocol: 'anthropic_messages' };
  cfg.logic = { ...cfg.logic, apiKey: 'test-logic-key', baseUrl: 'https://logic.invalid/v1/messages', model: 'test-logic', protocol: 'anthropic_messages' };
  cfg.fastRewrite = { ...cfg.fastRewrite, apiKey: 'test-rewrite-key', baseUrl: 'https://fastrewrite.invalid/v1/messages', model: 'test-rewrite', protocol: 'anthropic_messages', disableThinking: true };
  mockFetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('writer.invalid')) return sseResponse('主角顺着暗示继续行动。');
    if (url.includes('logic.invalid')) return logicPass3();
    if (url.includes('fastrewrite.invalid')) return heartResponder();
    if (url.includes('/embeddings')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => mockFetch(input as RequestInfo, init)) as typeof fetch;
  restoreMock = () => {
    globalThis.fetch = prevFetch;
    for (const [key, val] of prevEnv.entries()) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    invalidateEngineConfigCache();
  };
}

async function serverLifecycleTests(): Promise<void> {
  const env = await makeEnv();
  try {
    await env.ctx.pluginManager.ensureSynced();
    assert.equal(env.ctx.pluginManager.getEnabledPluginIds().has(PLUGIN_ID), true, '插件应默认启用');
    const saveId = 'sv_hypno';
    const { storePath, rootTurn } = seedSave(env, saveId);
    const settings = rules.sanitizeSettings(null);
    const configDefault = rules.sanitizeConfig(null);

    const cfg0 = (await actionOk(env, 'getConfig', {})).config as Config;
    assert.equal(cfg0.customWorld, '');
    assert.equal(cfg0.triggers.length, 4);
    let r = await action(env, 'saveConfig', { unknownField: 1 });
    assert.equal(r.status, 400);
    assert.equal(r.json.code, 'BAD_REQUEST');
    r = await action(env, 'saveConfig', { triggers: Array.from({ length: 201 }, (_, i) => ({ id: 'tr_' + i, text: '规则' + i })) });
    assert.equal(r.status, 400);
    r = await action(env, 'saveConfig', { rewrites: [{ id: 'rw_1', text: '长'.repeat(201) }] });
    assert.equal(r.status, 400);
    const saved = (await actionOk(env, 'saveConfig', { customWorld: '雾港', customMedium: null, triggers: [] })).config as Config;
    assert.equal(saved.customWorld, '雾港');
    assert.equal(saved.customMedium, '');
    assert.deepEqual(saved.triggers, []);
    const configPath = path.join(env.pluginDataDir, PLUGIN_ID, 'config.json');
    assert.equal(fs.existsSync(configPath), true, 'config.json 应落盘于 dataDir');
    fs.writeFileSync(configPath, '{broken json', 'utf8');
    const reloadRes = await jsonReq(env, 'POST', '/api/plugins/' + PLUGIN_ID + '/reload', {});
    assert.equal(reloadRes.status, 200, '损坏配置后 reload 应 200');
    await env.ctx.pluginManager.ensureSynced();
    const cfgFallback = (await actionOk(env, 'getConfig', {})).config as Config;
    assert.equal(cfgFallback.customWorld, '');
    assert.equal(cfgFallback.triggers.length, 4, '损坏 JSON 应回落默认配置');
    const resetCfg = (await actionOk(env, 'resetConfig', {})).config as Config;
    assert.equal(resetCfg.customWorld, '');
    assert.equal(resetCfg.triggers.length, 4);

    const compiledActive = rules.compileTurnPayload({ session: activeSession(), settings, config: configDefault });
    let meta = metaOf(env, saveId);
    let opsRes = await jsonReq(env, 'POST', '/api/saves/' + saveId + '/plugins/' + PLUGIN_ID + '/state-ops', {
      expectedHeadTurnId: meta.headTurnId, expectedTimelineRevision: meta.timelineRevision,
      expectedContentRevision: meta.contentRevision, ops: compiledActive.pluginStateOps,
    });
    assert.equal(opsRes.status, 200, 'state-ops 应 200');
    let states = await statesOf(env, saveId);
    assert.ok(String(states.find((s) => s.stateKey === '01_state')?.promptText || '').includes('触发'));
    meta = metaOf(env, saveId);
    r = await action(env, 'clearSessionHead', { saveId, expectedHeadTurnId: meta.headTurnId, expectedTimelineRevision: meta.timelineRevision, expectedContentRevision: meta.contentRevision, mode: 'bad' });
    assert.equal(r.status, 400);
    assert.equal(r.json.code, 'BAD_REQUEST');
    r = await action(env, 'clearSessionHead', { saveId, expectedHeadTurnId: meta.headTurnId, expectedTimelineRevision: meta.timelineRevision, expectedContentRevision: meta.contentRevision + 100, mode: 'all' });
    assert.equal(r.status, 409);
    assert.equal(r.json.code, 'REVISION_CONFLICT');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const job = env.queue.enqueue({ saveId, turnId: meta.headTurnId, proseVersion: 1, task: async () => { await gate; } });
    await sleep(30);
    r = await action(env, 'clearSessionHead', { saveId, expectedHeadTurnId: meta.headTurnId, expectedTimelineRevision: meta.timelineRevision, expectedContentRevision: meta.contentRevision, mode: 'all' });
    assert.equal(r.status, 409);
    assert.equal(r.json.code, 'AFTERMATH_BUSY');
    release();
    await job;
    await env.queue.waitForSaveIdle(saveId);
    states = await statesOf(env, saveId);
    assert.ok(String(states.find((s) => s.stateKey === '01_state')?.promptText || '').includes('触发'), '409 拒绝不得写入状态');
    meta = metaOf(env, saveId);
    r = await action(env, 'clearSessionHead', { saveId, expectedHeadTurnId: meta.headTurnId, expectedTimelineRevision: meta.timelineRevision, expectedContentRevision: meta.contentRevision, mode: 'all' });
    assert.equal(r.status, 200, '首次清空应 200：' + JSON.stringify(r.json));
    assert.equal((r.json.result as Record<string, unknown>).ok, true);
    meta = metaOf(env, saveId);
    r = await action(env, 'clearSessionHead', { saveId, expectedHeadTurnId: meta.headTurnId, expectedTimelineRevision: meta.timelineRevision, expectedContentRevision: meta.contentRevision, mode: 'all' });
    assert.equal(r.status, 200, '刷新快照后连续第二次清空也应 200');
    states = await statesOf(env, saveId);
    assert.equal(states.some((s) => s.stateKey === '02_rules'), false);
    assert.equal(states.some((s) => s.stateKey === '03_suggestions'), false);
    assert.ok(!states.find((s) => s.stateKey === '01_state')?.promptText);
    const introS = rules.normalizeSessionState({ ...rules.createEmptySessionState(), introPending: true, introNote: '初遇线索' });
    const introCompiled = rules.compileTurnPayload({ session: introS, settings, config: configDefault });
    meta = metaOf(env, saveId);
    opsRes = await jsonReq(env, 'POST', '/api/saves/' + saveId + '/plugins/' + PLUGIN_ID + '/state-ops', {
      expectedHeadTurnId: meta.headTurnId, expectedTimelineRevision: meta.timelineRevision,
      expectedContentRevision: meta.contentRevision, ops: introCompiled.pluginStateOps,
    });
    assert.equal(opsRes.status, 200);
    meta = metaOf(env, saveId);
    r = await action(env, 'clearSessionHead', { saveId, expectedHeadTurnId: meta.headTurnId, expectedTimelineRevision: meta.timelineRevision, expectedContentRevision: meta.contentRevision, mode: 'intro_only' });
    assert.equal(r.status, 200);
    states = await statesOf(env, saveId);
    assert.equal(states.some((s) => s.stateKey === '02_rules'), false);

    const captured: EngineLifecycleEvent[] = [];
    const unsub = env.ctx.eventBus.subscribe((ev) => { captured.push(ev); });
    const compileForTurn = rules.compileTurnPayload({ session: activeSession(), settings, config: configDefault });
    const turnOps = compileForTurn.pluginStateOps.map((op) => ({ pluginId: PLUGIN_ID, ...op }));
    const streamed = await streamTurn(env, saveId, {
      text: '按暗示展开行动', directorMode: 'turbo', pluginStateOps: turnOps,
      extensionContexts: [{ extensionId: PLUGIN_ID, source: 'application_plugin', title: 'HYPNO·LINK 本轮判定', content: '本轮判定上下文' }],
    });
    assert.equal(streamed.status, 200, '新回合流式应 200');
    assert.ok(streamed.text.includes('prose_done'));
    await env.queue.waitForSaveIdle(saveId);
    await waitFor(async () => (await attachmentsOf(env, saveId)).some((a) => a.slotKey === 'hypno-heart'), 6000, '自动心声附件未生成');
    const hearts = await attachmentsOf(env, saveId);
    const heart = hearts.find((a) => a.slotKey === 'hypno-heart');
    assert.ok(heart, '应生成 hypno-heart 附件');
    assert.equal(heart?.kind, 'markdown');
    assert.equal(heart?.invalidationPolicy, 'prose_bound');
    assert.equal(heart?.title, '潜意识心声');
    assert.equal(heart?.pluginId, PLUGIN_ID);
    assert.ok(String(heart?.textContent || '').length > 0);
    assert.equal(heart?.stale, false);
    assert.ok(captured.some((ev) => ev.type === 'plugin.push' && (ev.payload as Record<string, unknown> | undefined)?.type === 'heart_ready'), 'pushToClient 应广播 heart_ready');
    const headMeta = metaOf(env, saveId);
    const headTurnId = headMeta.headTurnId;
    const stInspect = new SaveStore(storePath);
    const inspectSnap = stInspect.getTurnInspectSnapshot(headTurnId);
    stInspect.close();
    assert.ok(inspectSnap, '新回合应有透视快照');
    const promptText = String(compileForTurn.pluginStateOps.find((o) => o.stateKey === '01_state')?.promptText || '');
    const segments = inspectSnap?.promptSegments || [];
    assert.ok(segments.some((seg) => seg.content.includes('<world_extension_context>')), 'L2 注入应含 <world_extension_context>');
    const stateHits = segments.filter((seg) => seg.content.includes(promptText));
    assert.ok(stateHits.length > 0, '新回合 Prompt 必须注入 01_state 文本');
    assert.ok(stateHits.every((seg) => seg.layer === 'L2_hot'), '插件状态只允许进入 L2_hot');
    assert.equal(segments.some((seg) => seg.layer !== 'L2_hot' && seg.content.includes('【HYPNO·LINK 状态】')), false, 'L0/L1 严禁出现插件状态');
    assert.ok((inspectSnap?.pluginContexts || []).some((c) => c.pluginId === PLUGIN_ID && c.source === 'state'));

    const editStore = new SaveStore(storePath);
    editStore.updateTurnProse(headTurnId, '原地编辑后的正文内容。');
    editStore.close();
    const staleAtt = (await attachmentsOf(env, saveId, headTurnId)).find((a) => a.slotKey === 'hypno-heart');
    assert.equal(staleAtt?.stale, true, '正文编辑后 prose_bound 附件必须标 stale');

    let manual = await action(env, 'generateHeartNow', { saveId, turnId: headTurnId });
    assert.equal(manual.status, 200, '手动心声应 200');
    const manualRes = manual.json.result as Record<string, unknown>;
    assert.equal(manualRes.ok, true);
    assert.ok(String(manualRes.heartText || '').length > 0);
    assert.equal((manualRes.attachment as TurnAttachmentRecord).stale, false);

    let slowCalls = 0;
    const defaultHeart = heartResponder;
    heartResponder = async () => {
      slowCalls += 1;
      const idx = slowCalls;
      if (idx === 1) await sleep(260);
      return anthropicText(idx === 1 ? '迟到的慢任务心声' : '抢先完成的新心声');
    };
    const slowPromise = action(env, 'generateHeartNow', { saveId, turnId: headTurnId });
    await waitFor(() => slowCalls >= 1, 2000, '慢任务 LLM 未启动');
    const fast = await action(env, 'generateHeartNow', { saveId, turnId: headTurnId });
    const slow = await slowPromise;
    heartResponder = defaultHeart;
    assert.equal(fast.status, 200);
    assert.equal((fast.json.result as Record<string, unknown>).ok, true);
    assert.equal(slow.status, 200);
    assert.equal((slow.json.result as Record<string, unknown>).ok, false);
    assert.equal((slow.json.result as Record<string, unknown>).code, 'STALE_TASK_TOKEN');

    r = await action(env, 'generateHeartNow', {});
    assert.equal(r.status, 400);
    assert.equal(r.json.code, 'BAD_REQUEST');
    r = await action(env, 'generateHeartNow', { saveId: 'no_such_save', turnId: 'x' });
    assert.equal(r.status, 404);
    assert.equal(r.json.code, 'NOT_FOUND');
    r = await action(env, 'generateHeartNow', { saveId, turnId: 'no_such_turn' });
    assert.equal(r.status, 404);
    assert.equal(r.json.code, 'NOT_FOUND');
    heartResponder = () => Promise.resolve(anthropicText(''));
    r = await action(env, 'generateHeartNow', { saveId, turnId: headTurnId });
    heartResponder = defaultHeart;
    assert.equal(r.status, 502);
    assert.equal(r.json.code, 'LLM_FAILED');
    unsub();

    const delMeta = metaOf(env, saveId);
    const delRes = await jsonReq(env, 'DELETE', '/api/saves/' + saveId + '/turns/' + headTurnId, { expectedRevision: delMeta.timelineRevision });
    assert.equal(delRes.status, 200, '删回应 200');
    assert.equal(metaOf(env, saveId).headTurnId, rootTurn.id);
    const afterRollback = await statesOf(env, saveId);
    assert.ok(!afterRollback.find((s) => s.stateKey === '01_state')?.promptText, '删回后状态应回滚到父回合空槽');
    assert.equal((await attachmentsOf(env, saveId, headTurnId)).length, 0, '删回应级联清理附件');

    const turnOps2 = rules.compileTurnPayload({ session: activeSession(), settings, config: configDefault }).pluginStateOps.map((op) => ({ pluginId: PLUGIN_ID, ...op }));
    const preRegen = await streamTurn(env, saveId, { text: '重续前的行动', directorMode: 'turbo', pluginStateOps: turnOps2 });
    assert.equal(preRegen.status, 200);
    assert.ok(preRegen.text.includes('prose_done'));
    await env.queue.waitForSaveIdle(saveId);
    const t2Id = metaOf(env, saveId).headTurnId;
    assert.ok(String((await statesOf(env, saveId)).find((s) => s.stateKey === '01_state')?.promptText || '').includes('触发'));
    const regenRes = await env.ctx.app.request('/api/saves/' + saveId + '/regenerate/stream', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targetTurnId: t2Id }),
    });
    const regenText = await regenRes.text();
    assert.equal(regenRes.status, 200, '覆盖重续应 200');
    assert.ok(regenText.includes('prose_done'));
    await env.queue.waitForSaveIdle(saveId);
    const newHeadId = metaOf(env, saveId).headTurnId;
    assert.notEqual(newHeadId, t2Id);
    const chkStore = new SaveStore(storePath);
    assert.equal(chkStore.getTurn(newHeadId)?.turnIndex, 1);
    chkStore.close();
    assert.ok(String((await statesOf(env, saveId)).find((s) => s.stateKey === '01_state')?.promptText || '').includes('触发'), '覆盖重续必须继承插件状态');
    await waitFor(async () => (await attachmentsOf(env, saveId)).some((a) => a.slotKey === 'hypno-heart' && !a.stale), 6000, '重续后心声附件未生成');
    const attBeforeResync = (await attachmentsOf(env, saveId)).length;
    const resync = await jsonReq(env, 'POST', '/api/saves/' + saveId + '/turns/' + newHeadId + '/resync-aftermath', {});
    assert.equal(resync.status, 200, '重抽场记应 200');
    await env.queue.waitForSaveIdle(saveId);
    assert.equal((await attachmentsOf(env, saveId)).length, attBeforeResync, '重抽场记应保留附件');
    assert.ok(String((await statesOf(env, saveId)).find((s) => s.stateKey === '01_state')?.promptText || '').includes('触发'), '重抽场记应保留插件状态');

    const forkRes = await jsonReq(env, 'POST', '/api/saves/' + saveId + '/fork', { turnId: newHeadId, title: 'HYPNO分叉' });
    assert.equal(forkRes.status, 200, '分叉应 200');
    const forkId = ((await forkRes.json()) as { newSaveId: string }).newSaveId;
    assert.ok(String((await statesOf(env, forkId)).find((s) => s.stateKey === '01_state')?.promptText || '').includes('触发'), '分叉档应保留插件状态');
    const fMeta = metaOf(env, forkId);
    const fClear = await action(env, 'clearSessionHead', { saveId: forkId, expectedHeadTurnId: fMeta.headTurnId, expectedTimelineRevision: fMeta.timelineRevision, expectedContentRevision: fMeta.contentRevision, mode: 'all' });
    assert.equal(fClear.status, 200);
    assert.ok(String((await statesOf(env, saveId)).find((s) => s.stateKey === '01_state')?.promptText || '').includes('触发'), '分叉档操作不得影响原档');

    const disRes = await jsonReq(env, 'POST', '/api/plugins/' + PLUGIN_ID + '/disable', {});
    assert.equal(disRes.status, 200, '禁用插件应 200');
    assert.equal((await env.ctx.app.request('/api/saves/' + saveId)).status, 200, '禁用插件后阅读旧档应 200');
    assert.equal((await statesOf(env, saveId)).length, 0, '禁用插件后默认过滤其状态');
    fs.rmSync(path.join(env.pluginsDir, PLUGIN_ID), { recursive: true, force: true });
    const rescanRes = await jsonReq(env, 'POST', '/api/plugins/rescan', {});
    assert.equal(rescanRes.status, 200, '删除插件目录后 rescan 应 200');
    assert.equal((await env.ctx.app.request('/api/saves/' + saveId)).status, 200, '删除插件后阅读旧档应 200');
    const afterDelStream = await streamTurn(env, saveId, { text: '删插件后继续推进', directorMode: 'turbo' });
    assert.equal(afterDelStream.status, 200, '删除插件后推进回合应 200');
    assert.ok(afterDelStream.text.includes('prose_done'));
    await env.queue.waitForSaveIdle(saveId);
    const delHead = metaOf(env, saveId).headTurnId;
    const delAfterDel = await jsonReq(env, 'DELETE', '/api/saves/' + saveId + '/turns/' + delHead, { expectedRevision: metaOf(env, saveId).timelineRevision });
    assert.equal(delAfterDel.status, 200, '删除插件后删回应 200');
    const resyncAfterDel = await jsonReq(env, 'POST', '/api/saves/' + saveId + '/turns/' + newHeadId + '/resync-aftermath', {});
    assert.equal(resyncAfterDel.status, 200, '删除插件后重抽场记应 200');
    await env.queue.waitForSaveIdle(saveId);
    console.log('✅ R1-D 隔离服务端：配置/409/心声附件/stale/STALE_TASK_TOKEN/L2/删回/重续/分叉/删插件全部通过');
  } finally {
    await env.cleanup();
  }
}

type MiniListener = (ev: { target: MiniEl }) => void;
interface MiniStyle {
  props: Record<string, string>;
  width?: string;
  setProperty: (k: string, v: string) => void;
}
interface MiniEl {
  tagName: string;
  className: string;
  dataset: Record<string, string>;
  style: MiniStyle;
  hidden: boolean;
  disabled: boolean;
  checked: boolean;
  value: string;
  title: string;
  type: string;
  maxLength: number;
  placeholder: string;
  textContent: string;
  parentElement: MiniEl | null;
  parentRoot: MiniRoot | null;
  children: MiniEl[];
  firstChild: MiniEl | null;
  listeners: Map<string, MiniListener[]>;
  classList: {
    toggle: (name: string, force?: boolean) => boolean;
    add: (...names: string[]) => void;
    remove: (...names: string[]) => void;
    contains: (name: string) => boolean;
  };
  set innerHTML(raw: string);
  append: (...nodes: MiniEl[]) => void;
  appendChild: (node: MiniEl) => MiniEl;
  insertBefore: (node: MiniEl, ref: MiniEl | null) => MiniEl;
  replaceChildren: () => void;
  remove: () => void;
  contains: (node: MiniEl | null) => boolean;
  closest: (sel: string) => MiniEl | null;
  querySelector: (sel: string) => MiniEl | null;
  querySelectorAll: (sel: string) => MiniEl[];
  addEventListener: (type: string, fn: MiniListener) => void;
  removeEventListener: (type: string, fn: MiniListener) => void;
  dispatch: (type: string) => void;
}
interface MiniRoot {
  children: MiniEl[];
  activeElement: MiniEl | null;
  append: (...nodes: MiniEl[]) => void;
  querySelector: (sel: string) => MiniEl | null;
  querySelectorAll: (sel: string) => MiniEl[];
  replaceChildren: () => void;
}

function makeMiniDom(): {
  documentStub: { createElement: (tag: string) => MiniEl };
  makeRoot: () => MiniRoot;
} {

  function matchSimple(el: MiniEl, sel: string): boolean {
    const attrMatches = [...sel.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
    let rest = sel.replace(/\[[^\]]+\]/g, '');
    if (rest.startsWith('.')) {
      const cls = rest.slice(1);
      if (!el.classList.contains(cls)) return false;
      rest = '';
    } else if (rest) {
      if (el.tagName.toLowerCase() !== rest.toLowerCase()) return false;
      rest = '';
    }
    for (const m of attrMatches) {
      const attr = m[1];
      const expected = m[2];
      if (attr.startsWith('data-')) {
        const key = attr.slice(5).replace(/-([a-z])/g, (_s, c: string) => c.toUpperCase());
        const actual = el.dataset[key];
        if (expected === undefined ? actual === undefined : actual !== expected) return false;
      } else if (attr === 'type') {
        if (expected !== undefined && el.type !== expected) return false;
      }
    }
    return true;
  }

  function walk(nodes: MiniEl[], out: MiniEl[]): void {
    for (const n of nodes) {
      out.push(n);
      walk(n.children, out);
    }
  }

  function parseHtml(html: string): MiniEl[] {
    const roots: MiniEl[] = [];
    const stack: MiniEl[] = [];
    const voidTags = new Set(['input', 'br', 'hr', 'img']);
    const tokenRe = /<(\/?)([a-zA-Z0-9-]+)([^>]*?)(\/?)>|([^<]+)/g;
    let match: RegExpExecArray | null;
    while ((match = tokenRe.exec(html)) !== null) {
      if (match[5] !== undefined) {
        const txt = match[5].trim();
        if (txt && stack.length > 0) stack[stack.length - 1].textContent += txt;
        continue;
      }
      const isClose = match[1] === '/';
      const tag = match[2];
      const attrStr = match[3] || '';
      const selfClose = match[4] === '/' || voidTags.has(tag.toLowerCase());
      if (isClose) {
        for (let i = stack.length - 1; i >= 0; i -= 1) {
          if (stack[i].tagName.toLowerCase() === tag.toLowerCase()) {
            stack.length = i;
            break;
          }
        }
        continue;
      }
      const el = createEl(tag);
      const attrRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(attrStr)) !== null) {
        const k = am[1];
        const v = am[2] ?? '';
        if (k === 'class') el.className = v;
        else if (k === 'type') el.type = v;
        else if (k === 'value') el.value = v;
        else if (k === 'hidden') el.hidden = true;
        else if (k === 'title') el.title = v;
        else if (k === 'placeholder') el.placeholder = v;
        else if (k.startsWith('data-')) {
          const dk = k.slice(5).replace(/-([a-z])/g, (_s, c: string) => c.toUpperCase());
          el.dataset[dk] = v;
        }
      }
      if (stack.length > 0) stack[stack.length - 1].appendChild(el);
      else roots.push(el);
      if (!selfClose) stack.push(el);
    }
    return roots;
  }

  function createEl(tagName: string): MiniEl {
    const classes = new Set<string>();
    let ownText = '';
    const el: MiniEl = {
      tagName: tagName.toUpperCase(),
      get className() {
        return [...classes].join(' ');
      },
      set className(val: string) {
        classes.clear();
        for (const c of String(val || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      dataset: {},
      style: {
        props: {},
        setProperty(k: string, v: string) {
          this.props[k] = v;
        },
      },
      hidden: false,
      disabled: false,
      checked: false,
      value: '',
      title: '',
      type: '',
      maxLength: 0,
      placeholder: '',
      get textContent() {
        if (el.children.length === 0) return ownText;
        return ownText + el.children.map((c) => c.textContent).join('');
      },
      set textContent(val: string) {
        ownText = val == null ? '' : String(val);
        if (el.children.length > 0) {
          for (const c of el.children) c.parentElement = null;
          el.children = [];
        }
      },
      parentElement: null,
      parentRoot: null,
      children: [],
      get firstChild() {
        return el.children[0] ?? null;
      },
      listeners: new Map(),
      classList: {
        toggle(name: string, force?: boolean) {
          const next = force === undefined ? !classes.has(name) : Boolean(force);
          if (next) classes.add(name);
          else classes.delete(name);
          return next;
        },
        add(...names: string[]) {
          for (const n of names) if (n) classes.add(n);
        },
        remove(...names: string[]) {
          for (const n of names) classes.delete(n);
        },
        contains(name: string) {
          return classes.has(name);
        },
      },
      set innerHTML(raw: string) {
        el.children = [];
        for (const child of parseHtml(raw)) el.appendChild(child);
      },
      append(...nodes: MiniEl[]) {
        for (const n of nodes) el.appendChild(n);
      },
      appendChild(node: MiniEl) {
        if (node.parentElement) node.remove();
        node.parentElement = el;
        el.children.push(node);
        return node;
      },
      insertBefore(node: MiniEl, ref: MiniEl | null) {
        if (node.parentElement) node.remove();
        node.parentElement = el;
        const idx = ref ? el.children.indexOf(ref) : -1;
        if (idx >= 0) el.children.splice(idx, 0, node);
        else el.children.push(node);
        return node;
      },
      replaceChildren() {
        for (const c of el.children) c.parentElement = null;
        el.children = [];
      },
      remove() {
        if (el.parentElement) {
          const p = el.parentElement;
          const idx = p.children.indexOf(el);
          if (idx >= 0) p.children.splice(idx, 1);
          el.parentElement = null;
          return;
        }
        if (el.parentRoot) {
          const r = el.parentRoot;
          const idx = r.children.indexOf(el);
          if (idx >= 0) r.children.splice(idx, 1);
          el.parentRoot = null;
        }
      },
      contains(node: MiniEl | null) {
        if (!node) return false;
        let cur: MiniEl | null = node;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      closest(sel: string) {
        let cur: MiniEl | null = el;
        while (cur) {
          if (matchSimple(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel: string) {
        return el.querySelectorAll(sel)[0] ?? null;
      },
      querySelectorAll(sel: string) {
        const all: MiniEl[] = [];
        walk(el.children, all);
        return all.filter((n) => matchSimple(n, sel));
      },
      addEventListener(type: string, fn: MiniListener) {
        const list = el.listeners.get(type) || [];
        list.push(fn);
        el.listeners.set(type, list);
      },
      removeEventListener(type: string, fn: MiniListener) {
        const list = el.listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatch(type: string) {
        const event = { target: el };
        let cur: MiniEl | null = el;
        while (cur) {
          for (const fn of [...(cur.listeners.get(type) || [])]) fn(event);
          cur = cur.parentElement;
        }
      },
    };
    return el;
  }

  return {
    documentStub: { createElement: createEl },
    makeRoot: () => {
      const root: MiniRoot = {
        children: [],
        activeElement: null,
        append(...nodes: MiniEl[]) {
          for (const n of nodes) {
            n.remove();
            n.parentRoot = root;
            root.children.push(n);
          }
        },
        querySelector(sel: string) {
          return root.querySelectorAll(sel)[0] ?? null;
        },
        querySelectorAll(sel: string) {
          const all: MiniEl[] = [];
          walk(root.children, all);
          return all.filter((n) => matchSimple(n, sel));
        },
        replaceChildren() {
          root.children = [];
        },
      };
      return root;
    },
  };
}

async function frontendRuntimeTests(): Promise<void> {
  const prevDoc = (globalThis as Record<string, unknown>).document;
  const prevFetch = globalThis.fetch;
  const { documentStub, makeRoot } = makeMiniDom();
  (globalThis as Record<string, unknown>).document = documentStub;
  try {
    const catalogMod = (await import(new URL('../../plugins/hypno-link/shared/catalog.mjs', import.meta.url).href)) as Record<string, unknown>;
    const uiMod = (await import(new URL('../../plugins/hypno-link/client/ui-render.mjs', import.meta.url).href)) as {
      createConsoleView: (root: unknown, actions: Record<string, unknown>) => { update: (vm: Record<string, unknown>) => void; unmount: () => void };
      createPopoverView: (root: unknown, actions: Record<string, unknown>) => { update: (vm: Record<string, unknown>) => void; unmount: () => void };
    };
    const clientMod = (await import(new URL('../../plugins/hypno-link/client.mjs', import.meta.url).href)) as {
      activate: (sdk: unknown) => Promise<() => void>;
    };

    // 1) createPopoverView 8 buttons carry data-action and trigger quickArm once
    const quickCalls: string[] = [];
    const popRoot = makeRoot();
    const popView = uiMod.createPopoverView(popRoot, {
      openConsole: () => undefined,
      quickArm: (id: string) => quickCalls.push(id),
    });
    const baseVm = {
      hasSave: true,
      busy: false,
      streaming: false,
      aftermathPending: false,
      settings: rules.sanitizeSettings(null),
      config: rules.sanitizeConfig(null),
      session: rules.normalizeSessionState({
        ...rules.createEmptySessionState(),
        primarySlot: { name: '陆青', activeEffects: [{ id: 'freeze', spellId: 'freeze', spellDisplay: '时停', detail: '', round: 1, attachedCommand: '' }], frozen: true, lastOutcome: null },
        multiTargets: [{ id: 'mt_1', name: '甲', activeEffects: [], frozen: false, lastOutcome: null }],
      }),
      ui: { tab: 'cast', selectedSpell: 'obey', mindLayer: 'auto', baseRate: 75, failMode: 'auto', ignoreMode: 'blind', exposeTarget: '', selectedTargetId: 'primary', groupRollMode: 'unified', primaryName: '陆青', attachedCommand: '', introPreset: 'drop', introNote: '' },
      skinId: 'modern',
      skin: { id: 'modern', name: '现代霓虹', badge: 'HYPNO·LINK', canvasPreset: 'rings' },
      skinVars: { '--hl-accent': '#7c9cff' },
      effectiveRate: 75,
      selectedTargetFrozen: true,
      activeEffects: [{ slotId: 'primary', slotLabel: '主目标「陆青」', effectId: 'freeze', spellDisplay: '时停', detail: '', frozen: true }],
      candidates: [],
      catalog: catalogMod,
      charge: { active: false, mode: 'now', progress: 0 },
      budgetReport: { extChars: 0, stateChars: 0, rulesChars: 0, suggestionsChars: 0, totalChars: 0, truncatedTriggerCount: 0, truncatedRewriteCount: 0 },
      ruleBudget: { truncatedTriggerCount: 0, truncatedRewriteCount: 0 },
      latestHeart: null,
      logs: [],
      staged: { active: true, summary: '已挂起' },
      notice: '',
      noticeTone: 'neutral',
    };
    popView.update(baseVm);
    const popBtns = popRoot.querySelector('[data-ref="grid"]')?.querySelectorAll('button') || [];
    assert.equal(popBtns.length, 8, '快捷浮层应渲染 8 个术式按钮');
    assert.ok(popBtns.every((b) => Boolean(b.dataset.action)), '快捷浮层 8 个按钮必须都带 data-action');
    const popFreeze = popBtns.find((b) => b.dataset.spell === 'freeze');
    assert.ok(popFreeze?.textContent.includes('解除时停'), '目标已冻结时快捷浮层应显示解除时停');
    popBtns.find((b) => b.dataset.spell === 'obey')?.dispatch('click');
    assert.deepEqual(quickCalls, ['obey'], '点击快捷浮层 obey 必须触发 quickArm 恰好 1 次');
    popView.unmount();

    // 2) createConsoleView: pill × single fire, freeze label, clear-staged, user-dir lock
    const clearCalls: Array<[string, string]> = [];
    let stagedCleared = 0;
    const conRoot = makeRoot();
    const conView = uiMod.createConsoleView(conRoot, {
      setTab: () => undefined,
      setTargetDir: () => undefined,
      addTarget: () => false,
      removeTarget: () => undefined,
      renameTarget: () => undefined,
      setSpell: () => undefined,
      setIgnoreMode: () => undefined,
      setBaseRate: () => undefined,
      setField: () => undefined,
      setHeavyOpt: () => undefined,
      requestCast: () => undefined,
      clearStaged: () => { stagedCleared += 1; },
      fastForwardCharge: () => undefined,
      cancelCharge: () => undefined,
      triggerHijack: () => undefined,
      clearAll: () => undefined,
      clearEffect: (slotId: string, effId: string) => clearCalls.push([slotId, effId]),
      addRule: () => false,
      updateRule: () => undefined,
      removeRule: () => undefined,
      applyIntro: () => undefined,
      clearIntro: () => undefined,
      sceneTemplate: () => undefined,
      regenerateHeart: () => undefined,
      deleteHeartCurrent: () => undefined,
      setSkin: () => undefined,
      resetConfig: () => undefined,
      createStage: () => null,
    });
    conView.update(baseVm);
    const pillBtn = conRoot.querySelector('[data-ref="effectPills"]')?.querySelector('button');
    assert.ok(pillBtn, '应渲染生效药丸解除按钮');
    pillBtn?.dispatch('click');
    assert.deepEqual(clearCalls, [['primary', 'freeze']], '点击药丸 × 必须触发 clearEffect 恰好 1 次');
    const freezeBtn = conRoot.querySelectorAll('[data-action="set-spell"]').find((b) => b.dataset.spell === 'freeze');
    assert.ok(freezeBtn?.textContent.includes('解除时停'), '目标冻结时控制台 freeze 按钮必须显示解除时停');
    const clearStagedBtn = conRoot.querySelector('[data-ref="clearStagedBtn"]');
    assert.equal(clearStagedBtn?.hidden, false, 'staged.active=true 时必须显示取消挂起按钮');
    clearStagedBtn?.dispatch('click');
    assert.equal(stagedCleared, 1, '点击取消挂起按钮必须调用 clearStaged');
    conView.update({ ...baseVm, session: { ...baseVm.session, target: 'user' } });
    assert.equal(conRoot.querySelector('[data-ref="selectedTarget"]')?.disabled, true, 'target=user 时必须禁用 selectedTarget');
    assert.equal(conRoot.querySelector('[data-input="newTarget"]')?.disabled, true, 'target=user 时必须禁用新增目标输入框');
    assert.equal(conRoot.querySelector('[data-action="add-target"]')?.disabled, true, 'target=user 时必须禁用添加目标按钮');
    assert.equal(conRoot.querySelector('[data-ref="multiList"]')?.querySelector('input')?.disabled, true, 'target=user 时必须禁用多人目标输入框');
    conView.unmount();

    // 3) client.mjs activate() runtime test: skin reload on save switch, targetDir guard, stale applyHeadOps guard, chatBanner reactive footer
    const fetchedUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchedUrls.push(url);
      const skinMatch = url.match(/skins\/([a-z]+)\.json/);
      const id = skinMatch ? skinMatch[1] : 'modern';
      const raw = fs.readFileSync(path.join(PLUGIN_SRC, 'assets', 'skins', id + '.json'), 'utf8');
      return new Response(raw, { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    const kvBySave: Record<string, Record<string, unknown>> = {
      sv_a: { skinOverride: 'cyber', targetDir: 'user' },
      sv_b: { skinOverride: 'ancient' },
    };
    const stateA = rules.applyOutcomeToSession(rules.createEmptySessionState(), castOf({ spellId: 'obey', targetName: '甲' }));
    let curSnap: Record<string, unknown> = {
      saveId: 'sv_a',
      headTurnId: 't_a1',
      timelineRevision: 1,
      contentRevision: 1,
      attachmentRevision: 0,
      streaming: false,
      aftermathPending: false,
      state: { characters: {} },
      pluginStates: [{ pluginId: PLUGIN_ID, stateKey: '01_state', value: stateA }],
      attachments: [],
    };
    let snapListener: ((s: Record<string, unknown>) => void) | null = null;
    const eventHandlers = new Map<string, Array<(ev: unknown) => void>>();
    let footerRenderer: ((root: unknown, ctx: Record<string, unknown>) => () => void) | null = null;
    let curSettings: Record<string, unknown> = { ...rules.sanitizeSettings(null), chatBanner: true };
    let resolveStaleOp: ((v: unknown) => void) | null = null;
    let staleOpCalls = 0;

    const sdk = {
      pluginId: PLUGIN_ID,
      invoke: async (name: string) => {
        if (name === 'getConfig') return { ok: true, config: rules.sanitizeConfig(null) };
        return { ok: true };
      },
      getSnapshot: () => curSnap,
      subscribeSnapshot: (fn: (s: Record<string, unknown>) => void) => {
        snapListener = fn;
        return () => {
          if (snapListener === fn) snapListener = null;
        };
      },
      state: {
        getAll: () => curSnap.pluginStates,
        get: (key: string) => (curSnap.pluginStates as Array<{ stateKey: string }>).find((x) => x.stateKey === key) || null,
        fetch: async () => curSnap.pluginStates,
        applyHeadOps: () =>
          new Promise((resolve) => {
            staleOpCalls += 1;
            resolveStaleOp = resolve;
          }),
      },
      settings: {
        get: () => ({ settings: curSettings, hasSecret: {} }),
        update: async (patch: Record<string, unknown>) => {
          curSettings = { ...curSettings, ...patch };
          return { settings: curSettings, hasSecret: {} };
        },
      },
      attachments: {
        list: () => [],
        delete: async () => ({ ok: true, attachmentRevision: 1 }),
      },
      getStagedPayload: () => null,
      clearStagedPayload: async () => ({ ok: true }),
      assetUrl: (rel: string) => {
        if (rel.startsWith('assets/skins/')) return 'https://local.invalid/' + rel;
        return new URL('../../plugins/hypno-link/' + rel, import.meta.url).href;
      },
      mediaUrl: (f: string) => f,
      events: {
        on: (type: string, fn: (ev: unknown) => void) => {
          const list = eventHandlers.get(type) || [];
          list.push(fn);
          eventHandlers.set(type, list);
          return () => {
            const cur = eventHandlers.get(type);
            if (!cur) return;
            const i = cur.indexOf(fn);
            if (i >= 0) cur.splice(i, 1);
          };
        },
      },
      stageTurnPayload: async () => ({ ok: true }),
      submitAction: async () => ({ ok: true }),
      fillInput: () => ({ ok: true }),
      ui: {
        mountFloatingPanel: (_id: string, renderer: (root: unknown, ctx: unknown) => { unmount: () => void }) => {
          const root = makeRoot();
          const handle = renderer(root, {});
          (sdk as unknown as { __consoleRoot?: unknown }).__consoleRoot = root;
          return () => handle.unmount();
        },
        mountActionPopover: () => () => undefined,
        registerTurnFooterRenderer: (_id: string, renderer: (root: unknown, ctx: Record<string, unknown>) => () => void) => {
          footerRenderer = renderer;
          return () => { footerRenderer = null; };
        },
        openFloatingPanel: () => true,
        closeFloatingPanel: () => true,
        toggleFloatingPanel: () => true,
        notify: () => undefined,
      },
      kv: {
        get: async (key: string) => kvBySave[String(curSnap.saveId)]?.[key],
        getAll: async () => ({ ...(kvBySave[String(curSnap.saveId)] || {}) }),
        set: async (key: string, val: unknown) => {
          const id = String(curSnap.saveId);
          kvBySave[id] = { ...(kvBySave[id] || {}), [key]: val };
          return { ok: true };
        },
        delete: async (key: string) => {
          const id = String(curSnap.saveId);
          if (kvBySave[id]) delete kvBySave[id][key];
          return { ok: true };
        },
      },
    };

    const cleanupClient = await clientMod.activate(sdk);
    try {
      const consoleRoot = (sdk as unknown as { __consoleRoot: MiniRoot }).__consoleRoot;
      assert.equal(consoleRoot.querySelector('[data-ref="targetChar"]')?.classList.contains('is-active'), true, '已落盘 01_state.target=char 不得被 kv.targetDir=user 覆盖');
      assert.ok(fetchedUrls.some((u) => u.includes('skins/cyber.json')), '初次加载应按 kv.skinOverride 拉取 cyber 皮肤');

      // footer reactive hide on chatBanner=false
      const footRoot = makeRoot();
      assert.ok(footerRenderer, '应注册 turn_footer 渲染器');
      const unFooter = (footerRenderer as (root: unknown, ctx: Record<string, unknown>) => () => void)(footRoot, { turnId: 't_a1', attachments: [] });
      assert.ok(footRoot.querySelector('.hl-banner'), 'chatBanner=true 时回合尾应渲染战报条');
      const bannerBox = consoleRoot.querySelector('[data-input="chatBanner"]')!;
      bannerBox.checked = false;
      bannerBox.dispatch('change');
      await sleep(30);
      assert.equal(footRoot.querySelector('.hl-banner'), null, '关闭 chatBanner 后回合尾战报条必须即时隐藏');

      // stale applyHeadOps ignored after save switch
      const pill = consoleRoot.querySelector('[data-ref="effectPills"]')?.querySelector('button');
      assert.ok(pill, 'sv_a 控制台应有生效药丸');
      pill?.dispatch('click');
      await waitFor(() => staleOpCalls === 1, 1000, 'applyHeadOps 未发出');
      curSnap = {
        saveId: 'sv_b',
        headTurnId: 't_b1',
        timelineRevision: 1,
        contentRevision: 1,
        attachmentRevision: 0,
        streaming: false,
        aftermathPending: false,
        state: { characters: {} },
        pluginStates: [],
        attachments: [],
      };
      (snapListener as unknown as (s: Record<string, unknown>) => void)?.(curSnap);
      await waitFor(() => fetchedUrls.some((u) => u.includes('skins/ancient.json')), 1500, '切档后应自动拉取目标档皮肤 ancient');
      const stalePayload = rules.applyOutcomeToSession(rules.createEmptySessionState(), castOf({ spellId: 'sensitize', targetName: '旧档脏状态' }));
      (resolveStaleOp as unknown as (v: unknown) => void)?.({
        ok: true,
        states: [{ pluginId: PLUGIN_ID, stateKey: '01_state', value: stalePayload }],
        contentRevision: 9,
      });
      await sleep(40);
      assert.equal(
        consoleRoot.querySelector('[data-ref="effectPills"]')?.children.length,
        0,
        '切档后返回的旧存档 applyHeadOps 响应必须被丢弃，不得污染新档视图',
      );
      unFooter();
    } finally {
      cleanupClient();
    }
    console.log('✅ R1-E 前端视图与控制器运行时回归（快捷浮层/药丸单次/解冻/取消挂起/切档皮肤/跨档守卫/战报条联动）通过');
  } finally {
    (globalThis as Record<string, unknown>).document = prevDoc;
    globalThis.fetch = prevFetch;
  }
}

async function hostProcessSmokeTest(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'df-hypno-hp-'));
  const savesDir = path.join(root, 'saves');
  const worldPacksDir = path.join(root, 'worldpacks');
  const presetsDir = path.join(root, 'presets');
  const assetsDir = path.join(root, 'assets');
  const tmpDir = path.join(root, 'tmp');
  const pluginsDir = path.join(root, 'plugins');
  const pluginDataDir = path.join(root, 'plugin-data');
  for (const dir of [savesDir, worldPacksDir, presetsDir, assetsDir, tmpDir, pluginsDir, pluginDataDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.cpSync(PLUGIN_SRC, path.join(pluginsDir, PLUGIN_ID), { recursive: true });
  const ctx = createAppContext({
    savesDir,
    worldPacksDir,
    presetsDir,
    assetsDir,
    tmpDir,
    pluginsDir,
    pluginDataDir,
    pluginsRegistryPath: path.join(pluginDataDir, '_registry.json'),
    personasPath: path.join(root, 'personas.json'),
    pluginRuntimeMode: 'host_process',
    aftermathQueue: new AftermathQueueManager(),
    coordinator: new SaveMutationCoordinator(),
    skipProcessHooks: true,
  });
  try {
    await ctx.pluginManager.ensureSynced();
    const getRes = await ctx.app.request('/api/plugins/' + PLUGIN_ID + '/actions/getConfig', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(getRes.status, 200, 'host_process getConfig 应 200');
    const getJson = (await getRes.json()) as { ok: boolean; result: { ok: boolean; config: Config } };
    assert.equal(getJson.ok, true);
    assert.equal(getJson.result.ok, true);
    const saveRes = await ctx.app.request('/api/plugins/' + PLUGIN_ID + '/actions/saveConfig', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ customWorld: '子进程测试域' }),
    });
    assert.equal(saveRes.status, 200, 'host_process saveConfig 应 200');
    const saveJson = (await saveRes.json()) as { ok: boolean; result: { ok: boolean; config: Config } };
    assert.equal(saveJson.result.config.customWorld, '子进程测试域');
    console.log('✅ R1-F host_process 子进程模式冒烟（getConfig / saveConfig / 干净退出）通过');
  } finally {
    try { await ctx.closeAll(); } catch (err) { console.warn('[verify-hypno-link] host_process closeAll 失败', err); }
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 }); } catch (err) { console.warn('[verify-hypno-link] host_process 清理失败', err); }
  }
}

async function main(): Promise<void> {
  console.log('🌀 启动 HYPNO·LINK 专项回归（纯逻辑 + 预算 + 隔离服务端生命周期 + 前端运行时 + 子进程模式）...\n');
  pureLogicTests();
  budgetTests();
  staticContractTests();
  await frontendRuntimeTests();
  installMockLlm();
  try {
    await serverLifecycleTests();
  } finally {
    restoreMock();
  }
  await hostProcessSmokeTest();
  console.log('\n🎉 HYPNO·LINK 专项回归全部通过');
}

main().catch((err) => {
  console.error('❌ HYPNO·LINK 专项回归失败：', err);
  process.exitCode = 1;
});
