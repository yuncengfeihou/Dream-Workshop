import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  applyTextRulesDetailed,
  DEFAULT_GLOBAL_TEXT_RULES,
  degradeProseToMarkdown,
  mergeTextRules,
  parseDisplayBlocks,
  TEXT_RULE_COMPONENT_TEMPLATES,
  upsertTextRuleInPlace,
} from '../../src/shared/text-rules.js';
import { buildThemeCssVars, resolveUiTheme } from '../../src/shared/themes.js';
import { WORLDPACK_LINT_RULE_COUNT } from '../../src/shared/worldpack-linter.js';
import type {
  ConditionSpec,
  LiveWorldState,
  WorldPackMeta,
  WorldPackEntity,
  WorldPackOpening,
  WorldPackUiExtension,
  TextTransformRule,
} from '../../src/shared/types.js';
import {
  buildWidgetSnapshot,
  compileSandboxWidgetSrcDoc,
  DREAMFORGE_WIDGET_PROTOCOL,
} from '../../src/shared/widget-sdk.js';
import { getExternalPaths, PROJECT_ROOT, SAVES_DIR, WORLDPACKS_DIR } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { createAppContext } from '../../src/server/index.js';
import { AftermathQueueManager } from '../../src/server/engine/aftermath-queue.js';
import { SaveMutationCoordinator } from '../../src/server/engine/orchestrator.js';
import { evaluateConditionSpec } from '../../src/server/engine/context/condition-evaluator.js';
import { ProseRenderer } from '../../src/web/components/ProseRenderer.js';
import {
  cleanConditionSpec,
  summarizeConditionSpec,
  extractRootAtomic,
  shouldSyncConditionDraft,
} from '../../src/web/components/ConditionSpecEditor.js';
import { resolveEffectiveOpeningPreview } from '../../src/shared/opening-state.js';
import { inspectMergedTextRules } from '../../src/shared/text-rules.js';
import { deriveEntityCard } from '../../src/shared/quick-entity.js';
import {
  extractAppearanceMetaSlice,
  extractConfigMetaSlice,
  extractMechanicsMetaSlice,
  extractMetaFormSlice,
  replaceAppearanceMetaSlice,
  replaceConfigMetaSlice,
  replaceMechanicsMetaSlice,
  resolveQuickEntityCard,
  validateQuickEntityDraft,
} from '../../src/web/components/WorldPackStudio.js';
import * as worldPackStudioModule from '../../src/web/components/WorldPackStudio.js';
import {
  buildInitialStatePatchPayload,
  normalizeCalendarConfigSlice,
  normalizeSidebarLayoutSlice,
  normalizeTerminologySlice,
  resolveVerifiedWorldPackId,
  syncInitialStateProtagonist,
} from '../../src/web/components/worldpack-studio-slices.js';
import { resolveVisibleSandboxTabs } from '../../src/web/components/SandboxDrawer.js';
import { resolveInitialDrawerOpen } from '../../src/web/App.js';
import { formatEventBadge, formatEventLedgerItem, UI_DOMAIN_TERMS, UI_TECHNICAL_TERM_LABELS } from '../../src/web/domainLabels.js';
import { TurnInspectContent } from '../../src/web/components/TurnInspectContent.js';
import type { TurnCacheDiffReport, TurnInspectSnapshot } from '../../src/shared/types.js';

function walkTsFiles(dir: string, ignoreSubdirs: string[] = []): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (ignoreSubdirs.includes(entry.name)) continue;
      out.push(...walkTsFiles(full, ignoreSubdirs));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

async function unlinkIfExistsWithRetry(filePath: string): Promise<void> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (!fs.existsSync(filePath)) return;
    try {
      fs.unlinkSync(filePath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') throw err;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
}

async function waitForHealth(baseUrl: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy within ${timeoutMs}ms`);
}

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} on ${init?.method || 'GET'} ${url}: ${text}`);
  }
  return JSON.parse(text) as T;
}

type M20AppContext = ReturnType<typeof createAppContext>;

async function m20Request<T>(
  ctx: M20AppContext,
  route: string,
  init?: RequestInit,
): Promise<T> {
  const response = await ctx.app.request(route, {
    headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const text = await response.text();
  assert.equal(response.status, 200, `M2-0: ${init?.method || 'GET'} ${route} -> ${response.status}: ${text}`);
  return JSON.parse(text) as T;
}

function assertM20Keys(value: object, expected: string[], label: string): void {
  assert.deepEqual(Object.keys(value).sort(), [...expected].sort(), `M2-0: ${label} 字段集合必须稳定`);
}

function assertM20PreservedMeta(meta: WorldPackMeta, baseline: WorldPackMeta): void {
  assert.deepEqual(meta.uiExtensions, baseline.uiExtensions, 'M2-0: 局部保存不得覆盖微件');
  assert.deepEqual(meta.textRules, baseline.textRules, 'M2-0: 局部保存不得覆盖文本规则');
  assert.equal(meta.uiConfig?.coverAsset, baseline.uiConfig?.coverAsset, 'M2-0: 局部保存不得覆盖封面');
  assert.equal(meta.uiConfig?.ambientAsset, baseline.uiConfig?.ambientAsset, 'M2-0: 局部保存不得覆盖环境资产');
  assert.deepEqual(meta.uiConfig?.regionAssets, baseline.uiConfig?.regionAssets, 'M2-0: 局部保存不得覆盖区域资产');
  assert.deepEqual(meta.uiConfig?.paletteOverrides, baseline.uiConfig?.paletteOverrides, 'M2-0: 局部保存不得覆盖调色板');
  assert.deepEqual(meta.uiConfig?.sidebarLayout?.futurePanel, { density: 'compact' }, 'M2-0: 未知 sidebarLayout 键必须保留');
}

function verifyM20PureSliceBaseline(
  baseline: WorldPackMeta,
  quickEntity: WorldPackEntity,
): void {
  const boundary = structuredClone(baseline);
  Object.assign(boundary, {
    tags: [],
    defaultPresetId: '',
    guardrailEnabled: false,
    guardrailRules: [],
    narrativeGuidance: {
      ...boundary.narrativeGuidance,
      antiComplianceDefault: '   ',
      chroniclerExtraRules: '   ',
    },
    calendarConfig: {
      ...boundary.calendarConfig,
      fallbackRuleText: '   ',
      childTracker: { characterName: '   ', label: '' },
      protagonistAppearance: { minAge: 0, note: '   ' },
    },
    meters: [],
    regions: [],
    uiConfig: {
      ...boundary.uiConfig,
      terminology: { turnUnit: '', appName: '   ' },
      sidebarLayout: {
        ...boundary.uiConfig?.sidebarLayout,
        showAgeClock: false,
        showMetersInHeader: false,
        defaultDrawerOpen: false,
        hiddenSections: [],
        futurePanel: { density: 'compact', futureFlag: false },
      },
    },
  });
  const boundarySnapshot = structuredClone(boundary);
  const baselineSnapshot = structuredClone(baseline);
  const config = extractConfigMetaSlice(boundary);
  const mechanics = extractMechanicsMetaSlice(boundary);
  const appearance = extractAppearanceMetaSlice(boundary);
  const form = extractMetaFormSlice(boundary);

  assertM20Keys(config, [
    'title', 'subtitle', 'author', 'genre', 'tags', 'protagonistName', 'defaultPresetId',
  ], '配置切片');
  assertM20Keys(appearance, ['uiConfig'], '外观切片');
  assertM20Keys(appearance.uiConfig, [
    'themePreset', 'defaultColorMode', 'fontPreset', 'terminology', 'sidebarLayout',
  ], '外观切片 uiConfig');
  assertM20Keys(mechanics, [
    'capabilities', 'calendarConfig', 'meters', 'characterMetrics', 'factionMetrics', 'buckets',
    'explicitSkills', 'regions', 'phaseNames', 'customModules', 'storyDirectives', 'headerFormatHint',
    'narrativeGuidance', 'guardrailEnabled', 'guardrailRules',
  ], '机制切片');
  assertM20Keys(form, [
    ...Object.keys(config), ...Object.keys(mechanics), ...Object.keys(appearance),
  ], '表单切片');

  assert.deepEqual(config.tags, []);
  assert.equal(config.defaultPresetId, null);
  assert.deepEqual(mechanics.guardrailRules, []);
  assert.equal(mechanics.guardrailEnabled, false);
  assert.ok(Object.hasOwn(mechanics.narrativeGuidance, 'antiComplianceDefault'));
  assert.equal(mechanics.narrativeGuidance.antiComplianceDefault, null);
  assert.ok(Object.hasOwn(mechanics.narrativeGuidance, 'chroniclerExtraRules'));
  assert.equal(mechanics.narrativeGuidance.chroniclerExtraRules, null);
  for (const key of Object.keys(appearance.uiConfig.terminology)) {
    assert.ok(Object.hasOwn(appearance.uiConfig.terminology, key));
    assert.equal(appearance.uiConfig.terminology[key], null, `M2-0: 空白术语 ${key} 必须归一为 null`);
  }
  assert.deepEqual(appearance.uiConfig.sidebarLayout.hiddenSections, []);
  assert.deepEqual(appearance.uiConfig.sidebarLayout.futurePanel, { density: 'compact', futureFlag: false });
  assert.equal(appearance.uiConfig.sidebarLayout.showAgeClock, false);
  assert.equal(appearance.uiConfig.sidebarLayout.showMetersInHeader, false);
  assert.equal(appearance.uiConfig.sidebarLayout.defaultDrawerOpen, false);
  assert.equal(Object.hasOwn(appearance.uiConfig, 'coverAsset'), false);
  assert.equal(Object.hasOwn(appearance.uiConfig, 'ambientAsset'), false);
  assert.equal(Object.hasOwn(appearance.uiConfig, 'regionAssets'), false);
  assert.equal(Object.hasOwn(appearance.uiConfig, 'paletteOverrides'), false);

  assert.ok(Object.hasOwn(mechanics.calendarConfig, 'fallbackRuleText'));
  assert.equal(mechanics.calendarConfig.fallbackRuleText, null);
  assert.ok(Object.hasOwn(mechanics.calendarConfig, 'childTracker'));
  assert.equal(mechanics.calendarConfig.childTracker, null);
  assert.ok(Object.hasOwn(mechanics.calendarConfig, 'protagonistAppearance'));
  assert.equal(mechanics.calendarConfig.protagonistAppearance, null);
  assert.deepEqual(mechanics.meters, []);
  assert.deepEqual(mechanics.regions, []);
  assert.equal(Object.hasOwn(form, 'uiExtensions'), false);
  assert.equal(Object.hasOwn(form, 'textRules'), false);
  assert.equal(Object.hasOwn(form.uiConfig || {}, 'coverAsset'), false);
  assert.equal(Object.hasOwn(form.uiConfig || {}, 'ambientAsset'), false);
  assert.equal(Object.hasOwn(form.uiConfig || {}, 'regionAssets'), false);
  assert.equal(Object.hasOwn(form.uiConfig || {}, 'paletteOverrides'), false);

  const invalidEntity: WorldPackEntity = {
    ...quickEntity,
    id: '',
    comment: '   ',
    content: '',
    minPhase: 0,
    maxPhase: null,
    mvuNames: ['   '],
  };
  const invalidSnapshot = structuredClone(invalidEntity);
  const entitiesSnapshot = structuredClone([quickEntity]);
  const errors = validateQuickEntityDraft(invalidEntity, [quickEntity], true);
  assertM20Keys(errors, ['comment', 'id', 'content', 'minPhase', 'mvuNames'], '词条错误输出');
  assert.equal(Object.hasOwn(errors, 'maxPhase'), false, 'M2-0: 无错误字段不得以 undefined 占位');
  assertM20Keys(validateQuickEntityDraft(quickEntity, [quickEntity], false), [], '合法词条错误输出');
  assert.equal(resolveQuickEntityCard(quickEntity), '首句正文。');
  assert.equal(resolveQuickEntityCard({ ...quickEntity, card: '手写摘要', activationPolicy: 'always' }), '手写摘要');
  assert.equal(resolveQuickEntityCard({ ...quickEntity, card: '', content: '   ', activationPolicy: 'always' }), '');

  const configReplaced = replaceConfigMetaSlice(boundary, baseline);
  const mechanicsReplaced = replaceMechanicsMetaSlice(boundary, baseline);
  const appearanceReplaced = replaceAppearanceMetaSlice(boundary, baseline);
  assert.deepEqual(configReplaced.uiConfig?.sidebarLayout?.futurePanel, boundary.uiConfig?.sidebarLayout?.futurePanel, 'M2-0: 放弃档案必须保留外观草稿');
  assert.deepEqual(configReplaced.meters, [], 'M2-0: 放弃档案必须保留机制草稿');
  assert.equal(configReplaced.title, baseline.title, 'M2-0: 放弃档案必须恢复基本信息基线');
  assert.deepEqual(appearanceReplaced.uiConfig?.sidebarLayout?.futurePanel, baseline.uiConfig?.sidebarLayout?.futurePanel, 'M2-0: 放弃外观必须恢复界面基线');
  assert.deepEqual(appearanceReplaced.meters, [], 'M2-0: 放弃外观必须保留机制草稿');
  assert.deepEqual(mechanicsReplaced.uiConfig?.sidebarLayout?.futurePanel, boundary.uiConfig?.sidebarLayout?.futurePanel);
  assert.deepEqual(mechanicsReplaced.meters, baseline.meters, 'M2-0: 放弃机制必须恢复机制基线');
  assertM20Keys(
    appearanceReplaced,
    Array.from(new Set([...Object.keys(boundary), ...Object.keys(extractAppearanceMetaSlice(baseline))])),
    '外观替换输出',
  );
  assertM20Keys(
    mechanicsReplaced,
    Array.from(new Set([...Object.keys(boundary), ...Object.keys(extractMechanicsMetaSlice(baseline))])),
    '机制替换输出',
  );
  for (const key of ['characterMetrics', 'customModules', 'factionMetrics', 'storyDirectives'] as const) {
    assert.ok(Object.hasOwn(mechanicsReplaced, key), `M2-0: 机制替换必须保留显式可选键 ${key}`);
    assert.equal(mechanicsReplaced[key], undefined, `M2-0: 缺省可选键 ${key} 必须保持 undefined`);
  }
  assert.deepEqual(boundary, boundarySnapshot, 'M2-0: 切片与替换函数不得修改 meta 原对象');
  assert.deepEqual(baseline, baselineSnapshot, 'M2-0: 切片与替换函数不得修改 savedMeta 原对象');
  assert.deepEqual(invalidEntity, invalidSnapshot, 'M2-0: 词条校验不得修改实体原对象');
  assert.deepEqual([quickEntity], entitiesSnapshot, 'M2-0: 词条校验不得修改实体列表');
  // P2-2：验证同优先级规则原位替换与串联命中统计
  const chainRuleA: TextTransformRule = {
    id: 'chain_a',
    name: '规则A_甲转乙',
    enabled: true,
    scope: 'on_store',
    pattern: '甲',
    flags: 'g',
    replacement: '乙',
    order: 50,
    source: 'worldpack',
  };
  const chainRuleB: TextTransformRule = {
    id: 'chain_b',
    name: '规则B_乙转丙',
    enabled: true,
    scope: 'on_store',
    pattern: '乙',
    flags: 'g',
    replacement: '丙',
    order: 50,
    source: 'worldpack',
  };
  const inPlaceUpdated = upsertTextRuleInPlace([chainRuleA, chainRuleB], { ...chainRuleA, enabled: true });
  assert.deepEqual(inPlaceUpdated.map((r) => r.id), ['chain_a', 'chain_b'], 'P2-2: 原位替换不得改变同 order 规则顺序');
  const chainedRes = applyTextRulesDetailed('输入甲', inPlaceUpdated, 'on_store');
  assert.equal(chainedRes.text, '输入丙', 'P2-2: 同优先级串联规则必须依次执行得到丙');
  assert.deepEqual(
    chainedRes.matchedRuleNames,
    ['规则A_甲转乙', '规则B_乙转丙'],
    'P2-2: 串联命中统计必须记录两条规则',
  );

  console.log('✅ M2-0 纯函数边界值、字段存在性、null/undefined 与不可变性基线通过！\n');
}

function verifyM21DirectSliceBaseline(
  baseline: WorldPackMeta,
  initialState: LiveWorldState,
): void {
  const appearanceBase = structuredClone(baseline);
  appearanceBase.uiConfig = {
    ...(appearanceBase.uiConfig || {}),
    themePreset: 'modern_neutral',
    coverAsset: 'asset:keep-cover',
    ambientAsset: 'asset:keep-ambient',
    regionAssets: { r1: 'asset:keep-r1' },
  };
  const appearanceDraft = structuredClone(appearanceBase);
  appearanceDraft.uiConfig = {
    ...appearanceDraft.uiConfig,
    themePreset: 'cyber_terminal',
    sidebarLayout: { showAgeClock: false },
  };
  const appearanceSaved = structuredClone(appearanceBase);
  appearanceSaved.uiConfig = {
    ...appearanceSaved.uiConfig,
    themePreset: 'classic_ink',
    sidebarLayout: { showAgeClock: true },
  };
  const appearanceReplaced = replaceAppearanceMetaSlice(appearanceDraft, appearanceSaved);
  assert.equal(appearanceReplaced.uiConfig?.themePreset, 'classic_ink');
  assert.equal(appearanceReplaced.uiConfig?.coverAsset, 'asset:keep-cover', 'M2-1: 替换外观切片不得抹除资产字段');
  assert.equal(appearanceReplaced.uiConfig?.ambientAsset, 'asset:keep-ambient');
  assert.deepEqual(appearanceReplaced.uiConfig?.regionAssets, { r1: 'asset:keep-r1' });
  assert.equal(appearanceDraft.uiConfig?.themePreset, 'cyber_terminal', 'M2-1: 替换外观切片不得原地修改草稿');

  const calendarMeta = structuredClone(baseline);
  Object.assign(calendarMeta, {
    calendarConfig: {
      ...calendarMeta.calendarConfig,
      fallbackRuleText: '   ',
      childTracker: { characterName: '   ', label: '' },
      protagonistAppearance: { minAge: 0, note: '   ' },
    },
  });
  const blankCalendarSnapshot = structuredClone(calendarMeta);
  assert.deepEqual(normalizeCalendarConfigSlice(calendarMeta), {
    ...calendarMeta.calendarConfig,
    fallbackRuleText: null,
    childTracker: null,
    protagonistAppearance: null,
  }, 'M2-1: 空白历法可选字段必须显式归一为 null');
  assert.deepEqual(calendarMeta, blankCalendarSnapshot, 'M2-1: 历法归一化不得修改原对象');
  Object.assign(calendarMeta, {
    calendarConfig: {
      ...calendarMeta.calendarConfig,
      fallbackRuleText: ' 规则文本 ',
      childTracker: { characterName: ' 子嗣名 ', label: '' },
      protagonistAppearance: { minAge: -3, note: ' 外貌描述 ' },
    },
  });
  const populatedCalendarSnapshot = structuredClone(calendarMeta);
  assert.deepEqual(normalizeCalendarConfigSlice(calendarMeta), {
    ...calendarMeta.calendarConfig,
    fallbackRuleText: ' 规则文本 ',
    childTracker: { characterName: ' 子嗣名 ', label: '子嗣' },
    protagonistAppearance: { minAge: 0, note: '外貌描述' },
  }, 'M2-1: 历法默认标签、年龄夹取与文本语义必须稳定');
  assert.deepEqual(calendarMeta, populatedCalendarSnapshot, 'M2-1: 历法归一化不得修改填充输入');

  const terminologyKeys = [
    'turnUnit', 'submitAction', 'saveUnit', 'newSaveAction', 'exportAction', 'sandboxTitle', 'appName',
    'prologueLabel', 'playLabel', 'libraryLabel', 'worldLabel', 'presetLabel', 'memoryLabel', 'inspectorLabel',
    'actionPromptPrefix', 'streamingLabel', 'overviewTab', 'charactersTab', 'memoryTab', 'canonTab',
  ] as const;
  const emptyTerminology = Object.fromEntries(terminologyKeys.map((key) => [key, null]));
  assert.deepEqual(normalizeTerminologySlice(), emptyTerminology, 'M2-1: 缺失术语必须保留全部显式 null 键');
  const terminologyInput = { turnUnit: ' 章 ', appName: '   ', futureTerm: '未知' };
  const terminologySnapshot = structuredClone(terminologyInput);
  assert.deepEqual(normalizeTerminologySlice(terminologyInput), {
    ...emptyTerminology,
    turnUnit: '章',
  }, 'M2-1: 术语必须去空白、丢弃未知键并保留 null 语义');
  assert.deepEqual(terminologyInput, terminologySnapshot, 'M2-1: 术语归一化不得修改原对象');

  const missingSidebarMeta = structuredClone(baseline);
  delete missingSidebarMeta.uiConfig;
  const missingSidebarSnapshot = structuredClone(missingSidebarMeta);
  assert.deepEqual(normalizeSidebarLayoutSlice(missingSidebarMeta), {
    showAgeClock: true,
    showMetersInHeader: true,
    defaultDrawerOpen: true,
    hiddenSections: [],
  }, 'M2-1: 缺失侧栏配置必须使用完整默认值');
  assert.deepEqual(missingSidebarMeta, missingSidebarSnapshot, 'M2-1: 侧栏归一化不得修改原对象');
  const sidebarMeta = structuredClone(baseline);
  sidebarMeta.uiConfig = {
    ...sidebarMeta.uiConfig,
    sidebarLayout: {
      showAgeClock: false,
      showMetersInHeader: false,
      defaultDrawerOpen: false,
      hiddenSections: ['author:custom'],
      futurePanel: { density: 'compact' },
    },
  };
  const sidebarSnapshot = structuredClone(sidebarMeta);
  const sidebar = normalizeSidebarLayoutSlice(sidebarMeta);
  assert.deepEqual(sidebar, sidebarMeta.uiConfig.sidebarLayout, 'M2-1: false、未知键与隐藏项必须精确保留');
  assert.notStrictEqual(sidebar.hiddenSections, sidebarMeta.uiConfig.sidebarLayout?.hiddenSections, 'M2-1: 隐藏项数组必须复制');
  assert.deepEqual(sidebarMeta, sidebarSnapshot, 'M2-1: 侧栏归一化不得修改原对象');

  const blankState = structuredClone(initialState);
  blankState.world.region = '   ';
  blankState.protagonist.rankTitle = '';
  blankState.protagonist.health = '   ';
  const blankStateSnapshot = structuredClone(blankState);
  assert.deepEqual(buildInitialStatePatchPayload(blankState), {
    world: { ...blankState.world, region: null },
    protagonist: { ...blankState.protagonist, rankTitle: null, health: null },
    characters: blankState.characters,
    worldEntities: blankState.worldEntities,
  }, 'M2-1: 初始状态空白字段必须构造显式 null');
  assert.deepEqual(blankState, blankStateSnapshot, 'M2-1: 初始状态载荷构造不得修改原对象');
  const trimmedState = structuredClone(initialState);
  trimmedState.world.region = ' core ';
  trimmedState.protagonist.rankTitle = ' 行者 ';
  trimmedState.protagonist.health = ' 良好 ';
  const trimmedStateSnapshot = structuredClone(trimmedState);
  assert.deepEqual(buildInitialStatePatchPayload(trimmedState), {
    world: { ...trimmedState.world, region: 'core' },
    protagonist: { ...trimmedState.protagonist, rankTitle: '行者', health: '良好' },
    characters: trimmedState.characters,
    worldEntities: trimmedState.worldEntities,
  }, 'M2-1: 初始状态非空文本必须去首尾空白');
  assert.deepEqual(trimmedState, trimmedStateSnapshot, 'M2-1: 初始状态载荷构造不得修改非空输入');

  const renameState = structuredClone(initialState);
  const from = renameState.protagonist.name;
  renameState.worldEntities = {
    'item:owned': {
      key: 'item:owned', name: '持有物', kind: 'item', status: 'active', owner: from,
      summary: '主角持有物', createdTurnId: 'turn_seed', updatedTurnId: 'turn_seed',
    },
    'item:other': {
      key: 'item:other', name: '他人物品', kind: 'item', status: 'active', owner: '其他人物',
      summary: '他人持有物', createdTurnId: 'turn_seed', updatedTurnId: 'turn_seed',
    },
  };
  const renameSnapshot = structuredClone(renameState);
  const renamed = syncInitialStateProtagonist(renameState, from, '新主角');
  assert.notStrictEqual(renamed, renameState, 'M2-1: 主角改名必须返回新对象');
  assert.equal(renamed.protagonist.name, '新主角');
  assert.equal(renamed.worldEntities?.['item:owned']?.owner, '新主角');
  assert.equal(renamed.worldEntities?.['item:other']?.owner, '其他人物');
  assert.deepEqual(renameState, renameSnapshot, 'M2-1: 主角改名不得修改原状态');
  assert.strictEqual(syncInitialStateProtagonist(renameState, '不匹配姓名', '新主角'), renameState, 'M2-1: 姓名不匹配必须原样返回');

  assert.strictEqual(worldPackStudioModule.extractAppearanceMetaSlice, extractAppearanceMetaSlice);
  assert.strictEqual(worldPackStudioModule.extractConfigMetaSlice, extractConfigMetaSlice);
  assert.strictEqual(worldPackStudioModule.extractMechanicsMetaSlice, extractMechanicsMetaSlice);
  assert.strictEqual(worldPackStudioModule.replaceAppearanceMetaSlice, replaceAppearanceMetaSlice);
  assert.strictEqual(worldPackStudioModule.replaceMechanicsMetaSlice, replaceMechanicsMetaSlice);
  assert.strictEqual(worldPackStudioModule.replaceConfigMetaSlice, replaceConfigMetaSlice);
  assert.strictEqual(worldPackStudioModule.extractMetaFormSlice, extractMetaFormSlice);
  assert.strictEqual(worldPackStudioModule.validateQuickEntityDraft, validateQuickEntityDraft);
  assert.strictEqual(worldPackStudioModule.resolveQuickEntityCard, resolveQuickEntityCard);
  assert.strictEqual(worldPackStudioModule.resolveVerifiedWorldPackId, resolveVerifiedWorldPackId);

  assert.equal(resolveVerifiedWorldPackId({ detailMetaId: 'wp_a', selectedWpId: 'wp_b' }), null, 'R-01: 详情与选中作品不一致必须拒绝');
  assert.equal(resolveVerifiedWorldPackId({ detailMetaId: 'wp_a', selectedWpId: 'wp_a', loading: true }), null, 'R-01: 加载中必须拒绝写入');
  assert.equal(resolveVerifiedWorldPackId({ detailMetaId: 'wp_a', selectedWpId: 'wp_a', loadError: '读取失败' }), null, 'R-01: 加载失败必须拒绝写入');
  assert.equal(resolveVerifiedWorldPackId({ detailMetaId: null, selectedWpId: 'wp_a' }), null, 'R-01: 缺详情必须拒绝写入');
  assert.equal(resolveVerifiedWorldPackId({ detailMetaId: 'wp_a', selectedWpId: null }), null, 'R-01: 缺选中作品必须拒绝写入');
  assert.equal(resolveVerifiedWorldPackId({ detailMetaId: 'wp_a', selectedWpId: 'wp_a', loading: false, loadError: null }), 'wp_a', 'R-01: 完全一致的已加载作品必须放行');

  const studioSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'web', 'components', 'WorldPackStudio.tsx'), 'utf8');
  assert.equal(WORLDPACK_LINT_RULE_COUNT, 23, 'R-10: WorldPack Lint 规则计数必须与 23 条规则真源一致');
  assert.equal((studioSource.match(/22 项/g) || []).length, 0, 'R-10: WorldPackStudio 不得残留硬编码的 22 项规则计数');
  assert.ok(studioSource.includes('WORLDPACK_LINT_RULE_COUNT'), 'R-10: WorldPackStudio 必须使用统一 Lint 规则计数');
  const lintJumpStart = studioSource.indexOf('const handleLintIssueJump');
  const lintJumpEnd = studioSource.indexOf('\n  const ', lintJumpStart + 1);
  assert.ok(lintJumpStart >= 0 && lintJumpEnd > lintJumpStart, 'R-10: 必须能定位体检问题跳转处理器');
  const lintJumpSource = studioSource.slice(lintJumpStart, lintJumpEnd);
  const capsJumpIndex = lintJumpSource.indexOf("setMechanicsActivePanel('caps');");
  const capsJumpStart = lintJumpSource.lastIndexOf('\n    if (', capsJumpIndex);
  const capsJumpEnd = lintJumpSource.indexOf('\n    }', capsJumpIndex);
  assert.ok(capsJumpIndex >= 0 && capsJumpStart >= 0 && capsJumpEnd > capsJumpIndex, 'R-10: 必须能定位能力与指标跳转分支');
  const capsJumpSource = lintJumpSource.slice(capsJumpStart, capsJumpEnd);
  assert.ok(capsJumpSource.includes("issue.code === 'INVALID_METER_TURN_LIMIT'"), 'R-10: 指标回合上限错误必须跳转能力面板');
  assert.ok(capsJumpSource.includes("setTab('mechanics');"), 'R-10: 指标回合上限错误必须进入玩法机制页签');
  for (const handler of ['handleSaveEntity', 'handleSaveRelation', 'handleSaveOpening', 'handleSaveMeta']) {
    const marker = `const ${handler}`;
    const start = studioSource.indexOf(marker);
    const end = studioSource.indexOf('\n  const ', start + marker.length);
    assert.ok(start >= 0 && end > start, `R-10: 必须能定位保存处理器 ${handler}`);
    const handlerSource = studioSource.slice(start, end);
    assert.match(
      handlerSource,
      /if \(seq !== wpLoadSeqRef\.current\) return(?: false)?;\r?\n\s*if \(!preLint\) return(?: false)?;/,
      `R-10: ${handler} 必须在体检网络失败时阻止保存`,
    );
  }
  const verifiedWriteEntrypoints = [
    'handleSaveEntity',
    'handleDeleteEntity',
    'handleSaveRelation',
    'handleDeleteRelation',
    'handleSaveOpening',
    'handleDeleteOpening',
    'handleSaveOpeningOrder',
    'handleSaveMeta',
    'persistUiExtensions',
    'handleManualLintClick',
  ];
  for (const entrypoint of verifiedWriteEntrypoints) {
    const marker = `const ${entrypoint}`;
    const start = studioSource.indexOf(marker);
    assert.ok(start >= 0, `R-01: 必须存在写入/体检入口 ${entrypoint}`);
    const end = studioSource.indexOf('\n  const ', start + marker.length);
    const entrypointSource = studioSource.slice(start, end >= 0 ? end : studioSource.length);
    assert.ok(entrypointSource.includes('resolveActiveTargetWpId()'), `R-01: ${entrypoint} 必须解析已验证目标作品`);
  }
  const switchStart = studioSource.indexOf('if (!preserveSelection)');
  const switchEnd = studioSource.indexOf('await api.getWorldPack(wpId)', switchStart);
  assert.ok(switchStart >= 0 && switchEnd > switchStart, 'R-01: 切换作品必须先清空旧表单再请求详情');
  const switchSource = studioSource.slice(switchStart, switchEnd);
  assert.ok(switchSource.includes('setDetail(null);'), 'R-01: 切换作品必须立即清空旧详情');
  assert.ok(switchSource.includes('setMetaDraft(null);'), 'R-01: 切换作品必须立即清空旧设定草稿');
  assert.ok(studioSource.includes('disabled={!verifiedTargetWpId || lintLoading}'), 'R-01: 主体检按钮必须在目标未验证时禁用');
  assert.ok(studioSource.includes('disabled={!verifiedTargetWpId}'), 'R-01: JSON 导出必须在目标未验证时禁用');
  assert.ok(studioSource.includes('正在读取作品设定…'), 'R-01: 必须提供明确的作品加载态');
  assert.ok(studioSource.includes('读取作品失败：{loadError}'), 'R-01: 必须提供明确的作品读取失败态');
  const scopedMetaSaveMarkers = [
    'const currentMetaTabDirty',
    'disabled={savingMeta || savingInitialState || !currentMetaTabDirty}',
    "tab === 'mechanics'",
    'handleDiscardMechanics',
    'handleDiscardAppearance',
    "title={!currentMetaTabDirty ? '当前页签无未保存改动' : undefined}",
    "onSave={() => void handleSaveMeta({ scope: 'mechanics' })}",
    "scope?: 'all' | 'config' | 'mechanics' | 'appearance'",
    'const isConfigScope',
    'extractMechanicsMetaSlice(metaDraft) as Partial<WorldPackMeta>',
    'extractAppearanceMetaSlice(metaDraft) as unknown as Partial<WorldPackMeta>',
    'extractConfigMetaSlice(metaDraft) as unknown as Partial<WorldPackMeta>',
    'replaceMechanicsMetaSlice(prev, savedMeta)',
    'replaceAppearanceMetaSlice(prev, savedMeta)',
    'replaceConfigMetaSlice(prev, savedMeta)',
    'replaceConfigMetaSlice(prev, syncedMeta)',
  ];
  for (const marker of scopedMetaSaveMarkers) {
    assert.ok(studioSource.includes(marker), `R-08/R-09: 分页签保存与放弃必须包含 ${marker}`);
  }

  const playWorkspaceSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'web', 'components', 'PlayWorkspace.tsx'), 'utf8');
  assert.ok(playWorkspaceSource.includes('key={`${activeSave.meta.id}:${turn.id}`}'), 'R-02/R-06: 回合卡必须按存档与回合复合键隔离');
  assert.ok(playWorkspaceSource.includes('saveId={activeSave.meta.id}'), 'R-02/R-06: 回合卡必须接收当前存档 ID');
  const turnCardSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'web', 'components', 'TurnCard.tsx'), 'utf8');
  assert.ok(turnCardSource.includes('key={`${saveId}:${turn.id}:${turn.proseVersion}`}'), 'R-02/R-06: 正文编辑器必须按存档、回合与版本复合键隔离');
  assert.ok(turnCardSource.includes('onSave={(draftText, alsoResync) => onSaveProseEdit(saveId, turn.id, draftText, alsoResync)}'), 'R-02/R-06: 正文保存必须显式绑定来源存档');
  const appSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'web', 'App.tsx'), 'utf8');
  const resyncStart = appSource.indexOf('const handleResyncAftermath');
  const resyncEnd = appSource.indexOf('const handleSaveProseEdit', resyncStart);
  assert.ok(resyncStart >= 0 && resyncEnd > resyncStart, 'R-02/R-06: 必须能定位场记重抽处理器');
  const resyncSource = appSource.slice(resyncStart, resyncEnd);
  assert.ok(resyncSource.includes('targetSaveId?: string'), 'R-02/R-06: 场记重抽必须支持显式目标存档');
  assert.ok(resyncSource.includes('const saveId = targetSaveId ?? activeSaveIdRef.current;'), 'R-02/R-06: 场记重抽必须优先使用显式目标存档');
  assert.ok(resyncSource.includes('if (!saveId || activeSaveIdRef.current !== saveId)'), 'R-02/R-06: 场记重抽必须拒绝跨存档调用');
  assert.equal(resyncSource.includes('!requestedTurn'), false, 'R-03: 窗口外回合不得因未加载而被前端拒绝');
  assert.equal(
    resyncSource.includes('if (!currentTurn || currentTurn.proseVersion !== requestedVersion)'),
    false,
    'R-03: 窗口外重抽不得被误判为正文版本冲突',
  );
  assert.match(
    resyncSource,
    /currentTurn\s*&&\s*requestedVersion !== undefined\s*&&\s*currentTurn\.proseVersion !== requestedVersion/,
    'R-03: 仅已加载且版本基准明确的回合需要执行前端版本漂移守卫',
  );
  const inWindowGuardIndex = resyncSource.indexOf('if (currentTurn)');
  const applyResyncIndex = resyncSource.indexOf("type: 'APPLY_TURN_RESYNC'");
  assert.ok(
    inWindowGuardIndex >= 0 && applyResyncIndex > inWindowGuardIndex,
    'R-03: 只有已加载回合才能派发窗口内结算合入',
  );
  const preservedRefresh = 'await refreshActiveSave(saveId, { preserveWindow: true, onlyIfCurrent: true });';
  assert.ok(
    resyncSource.split(preservedRefresh).length - 1 >= 2,
    'R-03: 版本漂移与正常成功路径都必须保留当前窗口并刷新存档',
  );
  assert.ok(
    resyncSource.includes('(requestedVersion === undefined || latest.proseVersion === requestedVersion)'),
    'R-03: 断线恢复不得因窗口外回合缺少版本基准而放弃状态核对',
  );
  assert.ok(
    appSource.includes('onResyncTurn={(turnId) => handleResyncAftermath(turnId)}'),
    'R-03: 记忆 DAG 必须接收并消费重抽结果而不是丢弃 Promise',
  );
  const memoryDagSource = fs.readFileSync(
    path.join(PROJECT_ROOT, 'src', 'web', 'components', 'MemoryDagWorkspace.tsx'),
    'utf8',
  );
  const memoryDagCompact = memoryDagSource.replace(/\s+/g, ' ');
  assert.ok(
    memoryDagCompact.includes('onResyncTurn?: ( turnId: string, ) => Promise<{ ok: boolean; degraded?: boolean; error?: string } | void>;'),
    'R-03: 记忆 DAG 回调类型必须显式返回成功、降级与错误信息',
  );
  const memoryResyncIndex = memoryDagSource.indexOf('const result = await onResyncTurn(fm.turnId);');
  const memoryResyncEndIndex = memoryDagSource.indexOf('disabled={aftermathLocked', memoryResyncIndex);
  assert.ok(
    memoryResyncIndex >= 0 && memoryResyncEndIndex > memoryResyncIndex,
    'R-03: 必须能定位记忆 DAG 的重新提取结果处理分支',
  );
  const memoryResyncSource = memoryDagSource.slice(memoryResyncIndex, memoryResyncEndIndex);
  const memoryElseIndex = memoryResyncSource.indexOf('} else {');
  assert.ok(memoryElseIndex > 0, 'R-03: 记忆 DAG 必须区分重抽失败与成功');
  const memoryFailureSource = memoryResyncSource.slice(0, memoryElseIndex);
  const memorySuccessSource = memoryResyncSource.slice(memoryElseIndex);
  assert.ok(memoryFailureSource.includes('result && !result.ok'), 'R-03: 重抽失败必须显示错误而不是误报成功');
  assert.ok(memoryFailureSource.includes('result.error') && memoryFailureSource.includes('result.degraded'), 'R-03: 重抽失败必须消费错误与降级信息');
  assert.equal(memoryFailureSource.includes('loadMemories'), false, 'R-03: 重抽失败不得重新加载并覆盖原结算展示');
  assert.ok(memorySuccessSource.includes('await loadMemories()'), 'R-03: 重抽成功必须刷新记忆列表');
  assert.ok(memorySuccessSource.includes('已重新提取该回记忆'), 'R-03: 重抽成功必须给出明确反馈');
  const proseEditStart = appSource.indexOf('const handleSaveProseEdit');
  const proseEditEnd = appSource.indexOf('const handleToggleEvent', proseEditStart);
  assert.ok(proseEditStart >= 0 && proseEditEnd > proseEditStart, 'R-02/R-06: 必须能定位正文润色处理器');
  const proseEditSource = appSource.slice(proseEditStart, proseEditEnd);
  assert.ok(proseEditSource.includes('async (targetSaveId: string, turnId: string, proseText: string, alsoResync: boolean)'), 'R-02/R-06: 正文保存必须接收显式目标存档');
  assert.ok(proseEditSource.includes('const saveId = targetSaveId;'), 'R-02/R-06: 正文保存不得从可变当前存档推导目标');
  assert.ok(proseEditSource.includes('api.editTurnProse(saveId, turnId, proseText)'), 'R-02/R-06: 正文保存 API 必须使用绑定存档');
  const editAwaitIndex = proseEditSource.indexOf('await api.editTurnProse(saveId, turnId, proseText)');
  const switchedSaveIndex = proseEditSource.indexOf('if (activeSaveIdRef.current !== saveId)');
  const dispatchIndex = proseEditSource.indexOf("type: 'APPLY_TURN_UPDATE'");
  assert.ok(editAwaitIndex >= 0 && switchedSaveIndex > editAwaitIndex && dispatchIndex > switchedSaveIndex, 'R-02/R-06: API 返回后必须先检查切档，再决定是否 dispatch');
  assert.ok(proseEditSource.includes('原存档正文已保存，当前已切换存档，未执行场记重抽'), 'R-02/R-06: 切档后保存成功必须明确提示未重抽');
  assert.ok(proseEditSource.includes('handleResyncAftermath(turnId, false, turn.proseVersion, saveId)'), 'R-02/R-06: 未切档时才允许对绑定存档重抽');

  const sliceSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'web', 'components', 'worldpack-studio-slices.ts'), 'utf8');
  assert.doesNotMatch(sliceSource, /from ['"]react(?:\/[^'"]*)?['"]|\b(?:window|document|fetch|XMLHttpRequest)\b|WorldPackStudio/);
  console.log('✅ M2-1 六个纯函数直接断言、不可变性与旧入口引用一致性通过！\n');
}

async function verifyM20ApiBaseline(
  ctx: M20AppContext,
  worldPackId: string,
  baseline: WorldPackMeta,
): Promise<void> {
  const detailRoute = `/api/worldpacks/${worldPackId}`;
  const metaRoute = `${detailRoute}/meta`;
  const readDetail = () => m20Request<{ meta: WorldPackMeta; initialState: LiveWorldState }>(ctx, detailRoute);
  let persisted = (await readDetail()).meta;
  const sidebarCases: Array<{
    name: string;
    patch: NonNullable<WorldPackMeta['uiConfig']>['sidebarLayout'];
  }> = [
    { name: 'showAgeClock', patch: { showAgeClock: false } },
    { name: 'showMetersInHeader', patch: { showMetersInHeader: false } },
    { name: 'defaultDrawerOpen', patch: { defaultDrawerOpen: false } },
    { name: 'hiddenSections', patch: { hiddenSections: [] } },
  ];

  for (const testCase of sidebarCases) {
    const singleDraft = structuredClone(persisted);
    singleDraft.uiConfig = {
      ...singleDraft.uiConfig,
      sidebarLayout: { ...singleDraft.uiConfig?.sidebarLayout, ...testCase.patch },
    };
    assert.notDeepEqual(
      extractAppearanceMetaSlice(singleDraft),
      extractAppearanceMetaSlice(persisted),
      `M2-0: ${testCase.name} 单独修改必须触发外观脏态`,
    );
    assert.deepEqual(
      extractConfigMetaSlice(singleDraft),
      extractConfigMetaSlice(persisted),
      `M2-0: ${testCase.name} 单独修改不得污染档案切片`,
    );
    assert.deepEqual(
      extractMechanicsMetaSlice(singleDraft),
      extractMechanicsMetaSlice(persisted),
      `M2-0: ${testCase.name} 单独修改不得污染机制切片`,
    );
    const payload = extractMetaFormSlice(singleDraft);
    assert.equal(Object.hasOwn(payload, 'uiExtensions'), false);
    assert.equal(Object.hasOwn(payload, 'textRules'), false);
    const saved = await m20Request<{ meta: WorldPackMeta }>(ctx, metaRoute, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    persisted = (await readDetail()).meta;
    assert.deepEqual(persisted.uiConfig?.sidebarLayout, singleDraft.uiConfig?.sidebarLayout, `M2-0: ${testCase.name} 必须精确持久化`);
    assert.deepEqual(saved.meta.uiConfig?.sidebarLayout, persisted.uiConfig?.sidebarLayout);
    assertM20PreservedMeta(persisted, baseline);

    const otherPageDraft = structuredClone(singleDraft);
    otherPageDraft.meters[0].label = '另一页未保存机制草稿';
    otherPageDraft.uiConfig = {
      ...otherPageDraft.uiConfig,
      sidebarLayout: {
        ...otherPageDraft.uiConfig?.sidebarLayout,
        showAgeClock: !persisted.uiConfig?.sidebarLayout?.showAgeClock,
      },
    };
    const discarded = replaceAppearanceMetaSlice(otherPageDraft, persisted);
    assert.deepEqual(discarded.uiConfig?.sidebarLayout, persisted.uiConfig?.sidebarLayout, 'M2-0: 放弃外观必须恢复刚保存基线');
    assert.equal(discarded.meters[0].label, '另一页未保存机制草稿', 'M2-0: 放弃外观必须保留另一页草稿');
  }

  const appearanceDraft = structuredClone(persisted);
  appearanceDraft.uiConfig = {
    ...appearanceDraft.uiConfig,
    sidebarLayout: { ...appearanceDraft.uiConfig?.sidebarLayout, showAgeClock: !persisted.uiConfig?.sidebarLayout?.showAgeClock },
  };
  appearanceDraft.meters[0].label = '不得落盘的机制草稿';
  const appearanceOnly = extractAppearanceMetaSlice(appearanceDraft);
  assertM20Keys(appearanceOnly, Object.keys(extractAppearanceMetaSlice(persisted)), '仅外观保存载荷');
  const appearanceSaved = await m20Request<{ meta: WorldPackMeta }>(ctx, metaRoute, {
    method: 'PATCH',
    body: JSON.stringify(appearanceOnly),
  });
  persisted = (await readDetail()).meta;
  assert.equal(persisted.uiConfig?.sidebarLayout?.showAgeClock, appearanceDraft.uiConfig?.sidebarLayout?.showAgeClock);
  assert.notEqual(persisted.meters[0].label, appearanceDraft.meters[0].label, 'M2-0: 仅保存外观不得把机制草稿写入服务端');
  assert.deepEqual(appearanceSaved.meta, persisted);
  assertM20PreservedMeta(persisted, baseline);
  const afterAppearanceSave = replaceAppearanceMetaSlice(appearanceDraft, persisted);
  assert.equal(afterAppearanceSave.meters[0].label, appearanceDraft.meters[0].label, 'M2-0: 外观保存后必须保留机制草稿');

  const mechanicsDraft = structuredClone(persisted);
  mechanicsDraft.uiConfig = {
    ...mechanicsDraft.uiConfig,
    sidebarLayout: { ...mechanicsDraft.uiConfig?.sidebarLayout, showMetersInHeader: !persisted.uiConfig?.sidebarLayout?.showMetersInHeader },
  };
  mechanicsDraft.meters[0].label = '仅机制保存值';
  const mechanicsOnly = extractMechanicsMetaSlice(mechanicsDraft);
  assertM20Keys(mechanicsOnly, Object.keys(extractMechanicsMetaSlice(persisted)), '仅机制保存载荷');
  const mechanicsSaved = await m20Request<{ meta: WorldPackMeta }>(ctx, metaRoute, {
    method: 'PATCH',
    body: JSON.stringify(mechanicsOnly),
  });
  persisted = (await readDetail()).meta;
  assert.equal(persisted.meters[0].label, mechanicsDraft.meters[0].label);
  assert.notEqual(persisted.uiConfig?.sidebarLayout?.showMetersInHeader, mechanicsDraft.uiConfig?.sidebarLayout?.showMetersInHeader, 'M2-0: 仅保存机制不得把配置草稿写入服务端');
  assert.deepEqual(mechanicsSaved.meta, persisted);
  assertM20PreservedMeta(persisted, baseline);
  const afterMechanicsSave = replaceMechanicsMetaSlice(mechanicsDraft, persisted);
  assert.equal(afterMechanicsSave.uiConfig?.sidebarLayout?.showMetersInHeader, mechanicsDraft.uiConfig?.sidebarLayout?.showMetersInHeader, 'M2-0: 机制保存后必须保留配置草稿');
  assert.equal(afterMechanicsSave.meters[0].label, mechanicsDraft.meters[0].label, 'M2-0: 机制保存后必须恢复机制已保存值');

  const boundary = structuredClone(persisted);
  Object.assign(boundary, {
    tags: [],
    defaultPresetId: null,
    guardrailEnabled: false,
    guardrailRules: [],
    narrativeGuidance: { ...boundary.narrativeGuidance, antiComplianceDefault: '   ', chroniclerExtraRules: '   ' },
    calendarConfig: {
      ...boundary.calendarConfig,
      fallbackRuleText: '   ',
      childTracker: { characterName: '   ', label: '' },
      protagonistAppearance: { minAge: 0, note: '   ' },
    },
    meters: [],
    uiConfig: {
      ...boundary.uiConfig,
      terminology: { turnUnit: '   ', appName: '' },
      sidebarLayout: { ...boundary.uiConfig?.sidebarLayout, hiddenSections: [] },
    },
  });
  persisted = (await m20Request<{ meta: WorldPackMeta }>(ctx, metaRoute, {
    method: 'PATCH',
    body: JSON.stringify(extractMetaFormSlice(boundary)),
  })).meta;
  persisted = (await readDetail()).meta;
  assert.deepEqual(persisted.tags, []);
  assert.equal(persisted.defaultPresetId, undefined);
  assert.deepEqual(persisted.guardrailRules, []);
  assert.equal(persisted.guardrailEnabled, false);
  assert.deepEqual(persisted.meters, []);
  assert.deepEqual(persisted.uiConfig?.sidebarLayout?.hiddenSections, []);
  assert.equal(Object.hasOwn(persisted.narrativeGuidance, 'antiComplianceDefault'), false);
  assert.equal(Object.hasOwn(persisted.narrativeGuidance, 'chroniclerExtraRules'), false);
  assert.equal(Object.hasOwn(persisted.calendarConfig, 'fallbackRuleText'), false);
  assert.equal(Object.hasOwn(persisted.calendarConfig, 'childTracker'), false);
  assert.equal(Object.hasOwn(persisted.calendarConfig, 'protagonistAppearance'), false);
  assert.equal(Object.hasOwn(persisted.uiConfig || {}, 'terminology'), false);
  assertM20PreservedMeta(persisted, baseline);

  const initialStateResult = await m20Request<{ initialState: LiveWorldState; meta: WorldPackMeta }>(
    ctx,
    `${detailRoute}/initial-state`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        world: { region: null },
        protagonist: { name: '改名后的主角', rankTitle: null, health: null },
      }),
    },
  );
  assert.equal(Object.hasOwn(initialStateResult.initialState.world, 'region'), false, 'M2-0: 显式 null 必须清空 world.region');
  assert.equal(Object.hasOwn(initialStateResult.initialState.protagonist, 'rankTitle'), false, 'M2-0: 显式 null 必须清空 rankTitle');
  assert.equal(Object.hasOwn(initialStateResult.initialState.protagonist, 'health'), false, 'M2-0: 显式 null 必须清空 health');
  assert.equal(initialStateResult.initialState.protagonist.name, '改名后的主角');
  assert.equal(initialStateResult.initialState.worldEntities?.['item:signal_beacon']?.owner, '改名后的主角');
  assert.equal(initialStateResult.initialState.worldEntities?.['item:sealed_case']?.owner, '其他人物');
  assert.equal(initialStateResult.meta.protagonistName, '改名后的主角');
  const finalDetail = await readDetail();
  assert.deepEqual(finalDetail.initialState, initialStateResult.initialState, 'M2-0: 初始状态保存后必须经 GET 重读一致');
  assert.equal(finalDetail.meta.protagonistName, '改名后的主角');
  assertM20PreservedMeta(finalDetail.meta, baseline);

  const detailBeforeRename = await readDetail();
  const oldProtagonistName = detailBeforeRename.initialState.protagonist.name;
  const nextProtagonistName = '同步改名后的主角';
  const staleInitialState = structuredClone(detailBeforeRename.initialState);
  const staleOwnedItem = staleInitialState.worldEntities?.['item:signal_beacon'];
  const staleThirdPartyItem = staleInitialState.worldEntities?.['item:sealed_case'];
  assert.ok(staleOwnedItem && staleThirdPartyItem, 'R-04: 改名回归夹具必须包含主角物品与第三方物品');
  assert.equal(staleOwnedItem.owner, oldProtagonistName, 'R-04: 夹具旧主角持有物必须指向旧主角名');
  staleThirdPartyItem.owner = '手工指定人物';
  const renamedMeta = await m20Request<{ meta: WorldPackMeta }>(ctx, metaRoute, {
    method: 'PATCH',
    body: JSON.stringify({ protagonistName: nextProtagonistName }),
  });
  assert.equal(renamedMeta.meta.protagonistName, nextProtagonistName, 'R-04: 元信息改名必须先成功');
  const syncedStaleState = syncInitialStateProtagonist(staleInitialState, oldProtagonistName, nextProtagonistName);
  assert.equal(syncedStaleState.protagonist.name, nextProtagonistName, 'R-04: 旧初始状态草稿必须同步主角名');
  assert.equal(syncedStaleState.worldEntities?.['item:signal_beacon']?.owner, nextProtagonistName, 'R-04: 旧主角持有物必须同步新主角名');
  assert.equal(syncedStaleState.worldEntities?.['item:sealed_case']?.owner, '手工指定人物', 'R-04: 第三方物品的人工 owner 必须保留');
  const simultaneousRenameResult = await m20Request<{ initialState: LiveWorldState; meta: WorldPackMeta }>(
    ctx,
    `${detailRoute}/initial-state`,
    {
      method: 'PATCH',
      body: JSON.stringify(buildInitialStatePatchPayload(syncedStaleState)),
    },
  );
  assert.equal(simultaneousRenameResult.meta.protagonistName, nextProtagonistName, 'R-04: 初始状态保存后元信息主角名必须一致');
  assert.equal(simultaneousRenameResult.initialState.protagonist.name, nextProtagonistName, 'R-04: 初始状态主角名必须同步');
  assert.equal(simultaneousRenameResult.initialState.worldEntities?.['item:signal_beacon']?.owner, nextProtagonistName, 'R-04: 持有物 owner 必须落盘为新主角名');
  assert.equal(simultaneousRenameResult.initialState.worldEntities?.['item:sealed_case']?.owner, '手工指定人物', 'R-04: 第三方物品人工 owner 必须原样落盘');
  const renamedSignal = simultaneousRenameResult.initialState.worldEntities?.['item:signal_beacon'];
  assert.ok(renamedSignal, 'R-04: 改名后的主角持有物必须存在');
  assert.equal(
    evaluateConditionSpec(
      {
      worldEntityChecks: [{ name: renamedSignal.name, ownerRole: 'protagonist' }],
      },
      {
        state: simultaneousRenameResult.initialState,
        currentRegion: simultaneousRenameResult.initialState.world.region ?? '',
        meta: simultaneousRenameResult.meta,
        allEntities: [],
      },
    ).matched,
    true,
    'R-04: 改名后的主角持有物必须满足 ownerRole=protagonist',
  );
  console.log('✅ M2-0 四项侧栏全链路、双向切片保存、边界落盘与初始状态契约通过！\n');
}

async function main() {
  console.log('🧪 启动造梦工坊 v0.4 Phase 4 全栈自动化验收套件（P4.1 沙盒微件 SDK + P4.2 双标杆微件）...\n');

  const cleanedOwner61 = cleanConditionSpec({
    worldEntityChecks: [{ name: '灯', kind: 'item', owner: '旧名', ownerRole: 'protagonist' }],
    anyOf: [{ worldEntityChecks: [{ name: '钥', kind: 'item', owner: '指定人物', ownerRole: undefined }] }],
  });
  assert.equal(cleanedOwner61?.worldEntityChecks?.[0].owner, undefined, 'P4-R2: 当前主角模式必须删除旧 owner 键');
  assert.equal(cleanedOwner61?.worldEntityChecks?.[0].ownerRole, 'protagonist');
  assert.equal(cleanedOwner61?.anyOf?.[0].worldEntityChecks?.[0].ownerRole, undefined, 'P4-R2: 指定姓名模式必须删除旧 ownerRole 键');
  assert.equal(cleanedOwner61?.anyOf?.[0].worldEntityChecks?.[0].owner, '指定人物');
  const cleanedNone61 = cleanConditionSpec({ worldEntityChecks: [{ name: '灯', kind: 'item', owner: '   ' }] });
  assert.equal(cleanedNone61?.worldEntityChecks?.[0].owner, undefined, 'P4-R2: 不限模式必须删除空 owner 键');
  assert.ok(summarizeConditionSpec(cleanedOwner61).join(' ').includes('当前主角持有'), 'P4-R2: 条件摘要必须区分当前主角持有');
  const rootCondition611: ConditionSpec = {
    minElapsedDays: 2,
    worldEntityChecks: [{ name: '灯', kind: 'item', owner: 'John ' }],
    anyOf: [{ minPhase: 2 }],
  };
  assert.deepEqual(
    extractRootAtomic(rootCondition611),
    {
      minElapsedDays: 2,
      worldEntityChecks: [{ name: '灯', kind: 'item', owner: 'John ' }],
    },
    'R-11: 根原子草稿必须剥离 anyOf 并保留未清洗输入',
  );
  assert.deepEqual(extractRootAtomic(undefined), {}, 'R-11: 未定义条件必须得到空根原子草稿');
  assert.equal(
    shouldSyncConditionDraft(rootCondition611, rootCondition611),
    false,
    'R-11: 同一个已发射条件对象不得回写并打断输入',
  );
  assert.equal(shouldSyncConditionDraft(undefined, {}), false, 'R-11: 两个空条件都不得触发草稿同步');
  assert.equal(shouldSyncConditionDraft(rootCondition611, {}), true, 'R-11: 空条件变为有效条件必须同步草稿');
  assert.equal(shouldSyncConditionDraft(undefined, rootCondition611), true, 'R-11: 有效条件被清空必须同步草稿');
  const blankOwnerDraft611 = extractRootAtomic({
    worldEntityChecks: [{ name: '灯', kind: 'item', owner: '' }],
  });
  assert.equal(blankOwnerDraft611.worldEntityChecks?.[0].owner, '', 'R-11: 指定姓名模式必须保留空 owner 以维持下拉框状态');
  const spacedOwnerDraft611 = extractRootAtomic({
    worldEntityChecks: [{ name: '灯', kind: 'item', owner: 'John ' }],
  });
  assert.equal(spacedOwnerDraft611.worldEntityChecks?.[0].owner, 'John ', 'R-11: 草稿必须保留正在输入的空格与未完成姓名');
  assert.equal(
    cleanConditionSpec({ worldEntityChecks: [{ name: '灯', kind: 'item', owner: '   ' }] })?.worldEntityChecks?.[0].owner,
    undefined,
    'R-11: 严格清洗仍必须删除纯空白 owner',
  );
  assert.equal(
    cleanConditionSpec({ worldEntityChecks: [{ name: '灯', kind: 'item', owner: 'John ' }] })?.worldEntityChecks?.[0].owner,
    'John',
    'R-11: 严格清洗仍必须裁剪非空 owner 首尾空格',
  );
  console.log('✅ P4-R2 条件三态清洗与摘要 PASSED');

  assert.equal(deriveEntityCard('  第一句。第二句！  '), '第一句。', 'P4-R2: 摘要必须取首句并保留句末标点');
  assert.equal(deriveEntityCard('第一行\n第二行'), '第一行', 'P4-R2: 摘要必须在换行处截断');
  assert.equal(deriveEntityCard('𠀀'.repeat(121)), '𠀀'.repeat(120), 'P4-R2: 摘要必须按 120 Unicode 码点截断');
  assert.equal(Array.from(deriveEntityCard('🧭'.repeat(121))).length, 120, 'P4-R2: 非 BMP 字符不得被劈裂');
  assert.equal(deriveEntityCard('   '), '', 'P4-R2: 空正文必须返回空摘要');
  const appSource62 = fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'web', 'App.tsx'), 'utf8');
  const bootstrapSource62 = appSource62.slice(appSource62.indexOf('const loadBootstrap'), appSource62.indexOf('void loadBootstrap'));
  assert.equal(bootstrapSource62.includes('api.createSave'), false, 'P4-R2: 启动加载不得自动建档');
  const openWorkSource62 = appSource62.slice(appSource62.indexOf('const handleOpenOrStartWorldPack'), appSource62.indexOf('const handleImportSaveFromHeader'));
  assert.equal(openWorkSource62.includes('api.createSave'), false, 'P4-R2: 开始游玩必须进入显式建档弹窗');
  const librarySource62 = fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'web', 'components', 'LibraryWorkspace.tsx'), 'utf8');
  assert.ok(librarySource62.includes('编辑作品') && librarySource62.includes('开始游玩'), 'P4-R2: 书架必须提供编辑作品与开始游玩入口');
  console.log('✅ P4-R2 显式建档 / 书架入口 / Unicode 摘要补齐 PASSED');

  const quickEntity62: WorldPackEntity = {
    id: 'ent_quick', comment: 'Quick', category: 'character', entityScope: 'single', minPhase: 1, maxPhase: null,
    mvuNames: ['Quick'], aliases: [], keywords: [], card: '', content: '首句正文。第二句。', constant: false,
    activationPolicy: 'auto', priority: 50,
  };
  assert.equal(validateQuickEntityDraft(quickEntity62, [], true).comment, undefined);
  assert.ok(validateQuickEntityDraft({ ...quickEntity62, comment: ' ' }, [], true).comment);
  assert.ok(validateQuickEntityDraft({ ...quickEntity62, content: ' ' }, [], true).content);
  assert.ok(validateQuickEntityDraft(quickEntity62, [quickEntity62], true).id);
  assert.ok(validateQuickEntityDraft(quickEntity62, [{ ...quickEntity62, id: 'ent_other' }], true).mvuNames);
  assert.ok(validateQuickEntityDraft({ ...quickEntity62, minPhase: 3, maxPhase: 2 }, [], true).maxPhase);
  assert.equal(resolveQuickEntityCard(quickEntity62), '首句正文。');
  assert.equal(resolveQuickEntityCard({ ...quickEntity62, card: '手写摘要' }), '手写摘要');
  assert.equal(
    resolveQuickEntityCard({ ...quickEntity62, constant: true, activationPolicy: 'auto' }),
    '首句正文。',
    'P4-R2: 原常驻词条切到 auto 后必须按当前策略补卡',
  );
  console.log('✅ P4-R2 词条字段校验 / 重复与范围错误 / 手写摘要保留 PASSED');

  // ==================== 1. 全源码零作品硬编码 & 沙盒安全静态审计 ====================
  console.log('--- [1/5] 全源码零作品硬编码 + iframe 沙盒权限安全审计 ---');
  const allSrcFiles = [
    ...walkTsFiles(path.join(PROJECT_ROOT, 'src', 'shared')),
    ...walkTsFiles(path.join(PROJECT_ROOT, 'src', 'server'), ['importers']),
    ...walkTsFiles(path.join(PROJECT_ROOT, 'src', 'web')),
  ];
  const forbiddenRegex = /顾清晏|纪铮|姜念之|李昭|松筠阁|文州林氏|2500–4000|6–18 字/;
  const violations: string[] = [];
  for (const fp of allSrcFiles) {
    const content = fs.readFileSync(fp, 'utf8');
    const m = content.match(forbiddenRegex);
    if (m) violations.push(`${path.relative(PROJECT_ROOT, fp)}: 命中「${m[0]}」`);
  }
  assert.equal(violations.length, 0, `发现作品硬编码：\n${violations.join('\n')}`);

  const frameCode = fs.readFileSync(
    path.join(PROJECT_ROOT, 'src', 'web', 'components', 'SandboxWidgetFrame.tsx'),
    'utf8',
  );
  const iframeSandboxMatches = [...frameCode.matchAll(/<iframe[\s\S]*?sandbox="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(iframeSandboxMatches.length >= 1, 'SandboxWidgetFrame 必须渲染带 sandbox 属性的 iframe');
  for (const sbVal of iframeSandboxMatches) {
    assert.equal(sbVal.trim(), 'allow-scripts', `iframe sandbox 必须严格仅为 "allow-scripts"，实际为 "${sbVal}"`);
  }
  assert.ok(frameCode.includes('ev.source !== iframeRef.current.contentWindow'), '必须验签 postMessage 来源窗口');
  console.log(`✅ [1/5] 扫描 ${allSrcFiles.length} 个源码文件 0 硬编码，iframe 沙盒权限静态安全审计 100% 通过！\n`);

  // ==================== 2. SDK 编译、安全转义与 inline_widget 解析/Markdown 降级 ====================
  console.log('--- [2/5] 验证 DreamForgeUI SDK 编译、流式安全 inline_widget 解析与 Markdown 降级 ---');
  const modernPhone: WorldPackUiExtension = {
    id: 'test_sidebar_panel',
    slot: 'sidebar_tab',
    title: '情报终端面板',
    enabled: true,
    minHeight: 360,
    htmlBundle: `<div id="app"></div><script>
const snap = window.DreamForgeUI.getSnapshot();
document.getElementById('app').textContent = snap.state.world.location;
</script>`,
  };
  const inlinePhone: WorldPackUiExtension = {
    id: 'test_inline_phone',
    slot: 'inline_widget',
    title: '通讯终端来讯',
    matchTag: 'intel_phone',
    enabled: true,
    minHeight: 160,
    htmlBundle: `<div id="msg"></div><script>
const snap = window.DreamForgeUI.getSnapshot();
document.getElementById('msg').textContent = (snap.inlineContext && snap.inlineContext.innerText) || '';
</script>`,
  };
  const actionPopoverExt: WorldPackUiExtension = {
    id: 'test_action_popover',
    slot: 'action_popover',
    title: '快捷行动浮层',
    enabled: true,
    minHeight: 220,
    htmlBundle: `<button id="go">stage</button><script>
document.getElementById('go').onclick = () => window.DreamForgeUI.stageTurnPayload({ extensionContext: '测试浮层上下文' });
</script>`,
  };

  assert.equal(modernPhone.slot, 'sidebar_tab');
  assert.equal(inlinePhone.slot, 'inline_widget');
  assert.equal(inlinePhone.matchTag, 'intel_phone');
  assert.equal(actionPopoverExt.slot, 'action_popover');

  const sampleProse = `〔2099-11-04 · 下城九区 · 酸雨〕
霓虹在湿漉漉的柏油路面上拉出长影。
<intel_phone sender="线人K" channel="暗频 #09" status="信号加密">四号码头巡逻队十分钟后换班，货在 C-12 集装箱。</intel_phone>
主角收起终端，走向码头阴影处。`;

  const blocks = parseDisplayBlocks(sampleProse, DEFAULT_GLOBAL_TEXT_RULES, [], false, [inlinePhone]);
  const widgetBlock = blocks.find((b) => b.type === 'inline_widget');
  assert.ok(widgetBlock && widgetBlock.type === 'inline_widget', '应成功解析 <intel_phone> 为 inline_widget 块');
  assert.equal(widgetBlock.extensionId, inlinePhone.id);
  assert.equal(widgetBlock.attributes.sender, '线人K');
  assert.equal(widgetBlock.attributes.channel, '暗频 #09');
  assert.ok(widgetBlock.innerText.includes('C-12 集装箱'));

  // 流式未闭合标签防闪烁验证
  const streamingTail = `雨声渐密。\n<intel_phone sender="线人K"`;
  const streamingBlocks = parseDisplayBlocks(streamingTail, DEFAULT_GLOBAL_TEXT_RULES, [], true, [inlinePhone]);
  assert.equal(streamingBlocks.length, 1);
  assert.equal(streamingBlocks[0].type, 'paragraph');
  assert.equal(streamingBlocks[0].text, '雨声渐密。');

  // Markdown 导出优雅降级验证
  const md = degradeProseToMarkdown(sampleProse, DEFAULT_GLOBAL_TEXT_RULES, [inlinePhone]);
  assert.ok(!md.includes('<intel_phone'), '导出 Markdown 绝不可残留原始微件标签');
  assert.ok(md.includes('通讯终端来讯') && md.includes('线人K') && md.includes('C-12 集装箱'));

  // v0.10：显式组件模板规则必须覆盖 7 种 DisplayBlock，且 React 渲染与 Markdown 降级均不残留原始标签。
  const extraComponentRules: TextTransformRule[] = [
    {
      id: 'test_system_callout',
      name: '系统提示',
      enabled: true,
      scope: 'for_display',
      pattern: '<system_callout>([\\s\\S]*?)<\\/system_callout>',
      flags: 'gi',
      component: 'system_callout',
      componentConfig: { bodyTemplate: '$1' },
      order: 60,
    },
    {
      id: 'test_sandbox_html',
      name: '沙盒标题',
      enabled: true,
      scope: 'for_display',
      pattern: '<sandbox_html title="([^"]*)">([\\s\\S]*?)<\\/sandbox_html>',
      flags: 'gi',
      component: 'sandbox_html',
      componentConfig: { titleTemplate: '$1', htmlTemplate: '$2' },
      order: 70,
    },
  ];
  const componentRules = mergeTextRules([...TEXT_RULE_COMPONENT_TEMPLATES, ...extraComponentRules]);
  const componentProse = [
    '<df-ornament>场景横幅</df-ornament>',
    '<system_callout>系统提示正文</system_callout>',
    '<info_card title="情报卡" subtitle="副标题">卡片正文</info_card>',
    '<chat speaker="通讯气泡">气泡正文</chat>',
    '<letter title="信笺标题">信笺正文</letter>',
    '<collapsible title="折叠附录">折叠正文</collapsible>',
    '<sandbox_html title="沙盒标题"><strong>沙盒正文</strong></sandbox_html>',
  ].join('\n');
  const componentBlocks = parseDisplayBlocks(componentProse, componentRules, [], false, []);
  assert.deepEqual(
    componentBlocks.map((block) => block.type),
    ['scene_banner', 'system_callout', 'info_card', 'chat_bubble', 'letter', 'collapsible', 'sandbox_html'],
    'Phase4: 7 种组件模板必须全部解析为对应 DisplayBlock',
  );
  const renderedComponents = renderToStaticMarkup(React.createElement(ProseRenderer, {
    prose: componentProse,
    textRules: componentRules,
    quoteHighlight: false,
  }));
  for (const marker of ['场景横幅', '系统提示正文', '情报卡', '通讯气泡', '信笺标题', '折叠附录', '沙盒标题', '沙盒正文']) {
    assert.ok(renderedComponents.includes(marker), `Phase4: ProseRenderer 必须渲染组件内容「${marker}」`);
  }
  assert.ok(renderedComponents.includes('<iframe'), 'Phase4: sandbox_html 必须渲染隔离 iframe');
  const componentMd = degradeProseToMarkdown(componentProse, componentRules);
  assert.ok(!/<\/?(?:df-ornament|system_callout|info_card|chat|letter|collapsible|sandbox_html)\b/.test(componentMd));
  for (const marker of ['系统提示正文', '卡片正文', '气泡正文', '信笺正文', '折叠正文', '沙盒正文']) {
    assert.ok(componentMd.includes(marker), `Phase4: Markdown 降级必须保留组件正文「${marker}」`);
  }

  // SDK srcDoc 编译与 XSS </script> 转义验证
  const cyberTheme = resolveUiTheme({ themePreset: 'cyber_terminal', defaultColorMode: 'dark' });
  const cssVars = buildThemeCssVars(cyberTheme);
  assert.ok(cssVars['--accent-primary'] === '#22d3ee');

  const testState: LiveWorldState = {
    world: {
      phase: 1,
      phaseName: '第一阶段',
      scriptState: '自由推演',
      eraDate: '2099-11-04',
      elapsedDays: 2,
      elapsedYears: 0,
      location: '旧港四号码头</script><script>alert(1)</script>',
      weather: '酸雨',
    },
    protagonist: {
      name: '林栖',
      baseAge: 26,
      age: 26,
      meters: { credits: 420 },
      currentFocus: '核查芯片',
    },
    characters: {},
    buckets: {},
    worldEntities: {},
    modules: {},
    directiveStates: {},
    openLoops: [],
    tombstones: [],
    historyDeviations: [],
    epistemicFacts: [],
      };
  const dummyMeta: WorldPackMeta = {
    schemaVersion: 3,
    id: 'test_pack',
    title: '测试世界包',
    subtitle: 'sub',
    author: 'tester',
    genre: '赛博',
    workKind: 'original',
    protagonistName: '林栖',
    headerFormatHint: '〔时间 · 地点 · 天气〕',
    calendarConfig: { daysPerYear: 365, benchmarks: [], generationMilestones: [] },
    capabilities: { entityMetrics: { protagonist: true } },
    meters: [{ key: 'credits', label: '信用点', unit: 'CR', min: 0, max: 1000, color: 'gold' }],
    buckets: [],
    explicitSkills: [],
    uiExtensions: [modernPhone, inlinePhone],
    narrativeGuidance: {
      safetyNailsDefault: [],
      optionDimensions: [],
    },
    phaseNames: { 1: '第一阶段' },
    sceneChoicesByPhase: {},
    guardrailRules: [],
  };
  const snap = buildWidgetSnapshot({
    saveId: 'sv1',
    saveTitle: '测试档',
    headTurnId: 'turn_1',
    streaming: false,
    worldPackMeta: dummyMeta,
    state: testState,
    latestTurn: null,
    latestEvents: [],
    formatEventBadge: () => '',
    theme: cyberTheme,
  });
  const compiledDoc = compileSandboxWidgetSrcDoc({
    htmlBundle: modernPhone.htmlBundle,
    channelId: 'ch_test_01',
    initialSnapshot: snap,
    slot: 'sidebar_tab',
  });
  assert.ok(compiledDoc.includes(DREAMFORGE_WIDGET_PROTOCOL));
  assert.ok(compiledDoc.includes('window, \'DreamForgeUI\''));
  assert.ok(compiledDoc.includes('--accent-primary: #22d3ee;'));
  assert.ok(!compiledDoc.includes('旧港四号码头</script>'), '内联 JSON 必须转义 </script> 防注入闭合');
  assert.ok(compiledDoc.includes('旧港四号码头\\u003c/script\\u003e'));
  console.log('✅ [2/5] SDK srcDoc 编译、</script> 防注入转义、流式安全 inline_widget 与 Markdown 降级全部通过！\n');

  // R4：侧边栏配置切片、运行纯函数、术语与低频折叠区。
  const r4Base: WorldPackMeta = {
    ...dummyMeta,
    uiConfig: {
      themePreset: 'cyber_terminal',
      terminology: { turnUnit: '章', overviewTab: '总览' },
      coverAsset: 'asset:cover',
      ambientAsset: 'asset:ambient',
      regionAssets: { core: 'asset:region' },
      paletteOverrides: { accentPrimary: '#22d3ee' },
      sidebarLayout: {
        showAgeClock: true,
        showMetersInHeader: true,
        defaultDrawerOpen: true,
        hiddenSections: ['age', 'author:custom'],
        futurePanel: { density: 'compact' },
      },
    },
    textRules: [{ id: 'author_rule', name: '作者规则', pattern: '旧', replacement: '新', flags: 'g', scope: 'on_store', order: 50, enabled: true }],
    uiExtensions: [modernPhone, inlinePhone],
  };
  const r4Cases: Array<{ name: string; patch: NonNullable<WorldPackMeta['uiConfig']>['sidebarLayout'] }> = [
    { name: 'showAgeClock', patch: { showAgeClock: false } },
    { name: 'showMetersInHeader', patch: { showMetersInHeader: false } },
    { name: 'defaultDrawerOpen', patch: { defaultDrawerOpen: false } },
    { name: 'hiddenSections clear', patch: { hiddenSections: [] } },
    { name: 'hiddenSections custom', patch: { hiddenSections: ['overview', 'author:custom'] } },
  ];
  for (const testCase of r4Cases) {
    const draft: WorldPackMeta = {
      ...structuredClone(r4Base),
      uiConfig: {
        ...structuredClone(r4Base.uiConfig),
        sidebarLayout: { ...structuredClone(r4Base.uiConfig?.sidebarLayout), ...testCase.patch },
      },
    };
    const appearanceSlice = extractAppearanceMetaSlice(draft);
    assert.notDeepEqual(appearanceSlice, extractAppearanceMetaSlice(r4Base), `R4: ${testCase.name} 必须触发外观脏态`);
    assert.deepEqual(extractConfigMetaSlice(draft), extractConfigMetaSlice(r4Base), `R4: ${testCase.name} 不得污染档案切片`);
    assert.deepEqual(extractMechanicsMetaSlice(draft), extractMechanicsMetaSlice(r4Base), `R4: ${testCase.name} 不得污染机制切片`);
    assert.equal(appearanceSlice.uiConfig.sidebarLayout.futurePanel && (appearanceSlice.uiConfig.sidebarLayout.futurePanel as { density: string }).density, 'compact');
    assert.ok(appearanceSlice.uiConfig.sidebarLayout.hiddenSections.includes('author:custom') || testCase.name === 'hiddenSections clear', 'R4: 未知隐藏键必须保留');
  }
  const appearanceDraft: WorldPackMeta = {
    ...structuredClone(r4Base),
    uiConfig: {
      ...structuredClone(r4Base.uiConfig),
      sidebarLayout: { ...structuredClone(r4Base.uiConfig?.sidebarLayout), showAgeClock: false },
    },
  };
  const bothDirty = structuredClone(appearanceDraft);
  bothDirty.meters[0].label = '机制草稿';
  const mechanicsRestored = replaceMechanicsMetaSlice(bothDirty, r4Base);
  assert.equal(mechanicsRestored.meters[0].label, '信用点', 'R4: 放弃机制切片必须恢复已保存基线');
  assert.equal(mechanicsRestored.uiConfig?.sidebarLayout?.showAgeClock, false, 'R4: 放弃机制切片必须保留界面草稿');
  const appearanceRestored = replaceAppearanceMetaSlice(bothDirty, r4Base);
  assert.equal(appearanceRestored.uiConfig?.sidebarLayout?.showAgeClock, true, 'R4: 放弃外观切片必须恢复已保存基线');
  assert.equal(appearanceRestored.meters[0].label, '机制草稿', 'R4: 放弃外观切片必须保留机制草稿');
  const missingSidebarBase = structuredClone(r4Base);
  delete missingSidebarBase.uiConfig?.sidebarLayout;
  const missingSidebarDirty: WorldPackMeta = {
    ...structuredClone(missingSidebarBase),
    uiConfig: {
      ...structuredClone(missingSidebarBase.uiConfig),
      sidebarLayout: { showAgeClock: false },
    },
  };
  assert.notDeepEqual(extractAppearanceMetaSlice(missingSidebarDirty), extractAppearanceMetaSlice(missingSidebarBase), 'R4: 缺省基线改为 false 必须触发脏态');
  missingSidebarDirty.uiConfig = {
    ...missingSidebarDirty.uiConfig,
    sidebarLayout: { ...missingSidebarDirty.uiConfig?.sidebarLayout, showAgeClock: true },
  };
  assert.deepEqual(extractAppearanceMetaSlice(missingSidebarDirty), extractAppearanceMetaSlice(missingSidebarBase), 'R4: 缺省基线改回 true 必须恢复非脏态');
  const narrowPatch = extractMetaFormSlice(appearanceDraft);
  assert.equal(narrowPatch.uiConfig?.sidebarLayout?.showAgeClock, false);
  assert.deepEqual(narrowPatch.uiConfig?.sidebarLayout?.hiddenSections, ['age', 'author:custom']);
  assert.equal(narrowPatch.uiExtensions, undefined);
  assert.equal(narrowPatch.textRules, undefined);
  assert.equal(narrowPatch.uiConfig?.coverAsset, undefined);
  assert.equal(narrowPatch.uiConfig?.ambientAsset, undefined);
  assert.equal(narrowPatch.uiConfig?.regionAssets, undefined);

  assert.deepEqual(resolveVisibleSandboxTabs(['overview', 'characters', 'memory', 'canon'], ['probe'], ['characters', 'unknown']), ['overview', 'memory', 'canon', 'ext:probe']);
  const hiddenCurrentTabs = resolveVisibleSandboxTabs(['overview', 'characters', 'memory'], [], ['overview']);
  assert.equal(hiddenCurrentTabs.includes('overview'), false);
  assert.equal(hiddenCurrentTabs[0], 'characters', 'R4: 当前页被隐藏时必须切到首个可见页');
  assert.deepEqual(resolveVisibleSandboxTabs(['overview', 'characters'], ['probe'], ['overview', 'characters']), ['ext:probe']);
  assert.deepEqual(resolveVisibleSandboxTabs(['overview'], [], ['overview', 'unknown']), []);
  assert.deepEqual(resolveVisibleSandboxTabs(['overview'], [], ['unknown']), ['overview']);
  assert.equal(resolveInitialDrawerOpen({ viewportWidth: 1440, defaultDrawerOpen: true }), true);
  assert.equal(resolveInitialDrawerOpen({ viewportWidth: 1440, defaultDrawerOpen: false }), false);
  assert.equal(resolveInitialDrawerOpen({ viewportWidth: 1099, defaultDrawerOpen: true }), false);
  assert.equal(UI_DOMAIN_TERMS.entity, '设定词条');
  assert.equal(UI_DOMAIN_TERMS.chronicler, '场记');
  assert.ok(UI_TECHNICAL_TERM_LABELS.L0_cold.includes('极冷固定上下文'));
  assert.equal(extractAppearanceMetaSlice(r4Base).uiConfig.terminology.turnUnit, '章', 'R4: 作者自定义术语必须保留');
  const ledgerEvent = {
    id: 'ev_r4', turnId: 'turn_r4', seq: 1, enabled: true, source: 'system_rule' as const, createdAt: 1,
    payload: { type: 'METER_CHANGED' as const, meterKey: 'credits', delta: -10, reason: '测试' },
  };
  assert.deepEqual(formatEventLedgerItem(ledgerEvent, dummyMeta), { tag: '数值', group: '状态', detail: '信用点 -10 测试' });
  assert.equal(formatEventBadge(ledgerEvent, dummyMeta), '信用点 -10 测试');
  const calendarSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/web/components/WorldPackCalendarConfigEditor.tsx'), 'utf8');
  assert.ok(!calendarSource.includes('showAgeClock'), 'R4: 历法编辑器不得保留年龄标尺双入口');
  const entityDetailsSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/web/components/WorldPackEntityDetails.tsx'), 'utf8');
  assert.ok(entityDetailsSource.includes('entity-advanced-identity') && entityDetailsSource.includes('open={entityFieldErrors.id ? true : undefined}'));
  const rulesSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/web/components/TextRulesWorkspace.tsx'), 'utf8');
  assert.ok(rulesSource.includes('rule-regex-flags') && rulesSource.includes('open={regexValidationError ? true : undefined}'));
  const settingsSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/web/components/InspectorSettingsWorkspace.tsx'), 'utf8');
  assert.ok(settingsSource.includes('advanced-retrieval-settings') && settingsSource.includes('open={retrievalValidationError ? true : undefined}'));

  // v0.12（R2）：缓存诊断 UI、窗口上限输入与 Copilot 多跳状态回归
  const turnInspectSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/web/components/TurnInspectContent.tsx'), 'utf8');
  assert.ok(turnInspectSource.includes('缓存前缀诊断'), 'v0.12: 透视镜必须提供缓存前缀诊断卡');
  assert.ok(
    turnInspectSource.includes('overflow-x-auto') && turnInspectSource.includes('whitespace-pre-wrap break-all'),
    'v0.12: 行级 Diff 容器必须禁止挤爆布局并允许断行',
  );
  assert.ok(
    turnInspectSource.includes('segmentStatuses') && turnInspectSource.includes('CACHE_SLOT_META'),
    'v0.12: Prompt 分段必须显示缓存状态徽章',
  );
  assert.ok(
    turnInspectSource.includes('正文主笔窗口占用') && turnInspectSource.includes('writerContextWindowTokens'),
    'v0.12: 透视镜必须显示可选主笔窗口占比条',
  );
  assert.ok(
    turnInspectSource.includes('reportedHitRate') && turnInspectSource.includes('estimatedHitRate') && turnInspectSource.includes('hitRateDeltaPct'),
    'v0.12: 缓存诊断卡必须展示实报/估算命中率与较上回 Δ',
  );
  assert.ok(
    settingsSource.includes('writer-context-window-input') && settingsSource.includes('clearContextWindowTokens') &&
      settingsSource.includes('contextWindowValidationError'),
    'v0.12: 设置页必须提供窗口上限输入、清空与非法值拦截',
  );
  assert.ok(settingsSource.includes('12→24 长窗稳缓存'), 'v0.12: 设置页必须新增 12→24 长窗稳缓存芯片');

  // S4: TurnInspectContent 真实服务端渲染断言（覆盖正常续写 / L0 断层 Diff / 窗口 85% 与 95% / cacheDiff=null）
  {
    const renderSnapshot4: TurnInspectSnapshot = {
      turnId: 't_v012_render',
      turnIndex: 2,
      createdAt: 1,
      directorMode: 'turbo',
      writerModel: 'writer-test',
      writerProtocol: 'anthropic_messages',
      routingMode: 'local_graph_fts',
      memoryRerankMode: 'tiered_auto',
      memoryMethod: 'rrf_jev',
      queryRewriteMode: 'off',
      presentCharacterHints: ['沈砚'],
      timings: {
        pass0Ms: 12,
        pass1Ms: 0,
        pass2FirstTokenMs: 120,
        pass2TotalMs: 260,
      },
      tokenUsage: {
        writerInputTokens: 1000,
        writerCacheReadTokens: 800,
        writerCacheCreateTokens: 0,
        writerOutputTokens: 24,
      },
      layerSummary: {
        l0ColdChars: 120,
        l0ColdEstTokens: 1200,
        l0VolumesChars: 0,
        l0VolumesEstTokens: 0,
        l1WindowTurns: 2,
        l1WindowChars: 100,
        l1WindowEstTokens: 800,
        l2HotChars: 20,
        l2HotEstTokens: 100,
        totalChars: 240,
        totalEstTokens: 2100,
      },
      activatedEntities: [],
      candidateEntities: [],
      recalledMemories: [],
      candidateMemories: [],
      activeOpenLoopsCount: 0,
      relationsCount: 0,
      promptSegments: [
        {
          layer: 'L0_cold',
          label: 'L0 极冷前缀',
          chars: 120,
          estimatedTokens: 1200,
          cacheControl: true,
          role: 'system',
          content: '<writer_rules>规则</writer_rules>\n<constant_lore>旧设定</constant_lore>',
        },
        {
          layer: 'L1_window',
          label: 'L1 滑窗 · 第 1 回 · 玩家输入',
          chars: 100,
          estimatedTokens: 800,
          cacheControl: false,
          role: 'user',
          turnIndex: 1,
          content: '调查旧港',
        },
      ],
    };
    const healthyDiff: TurnCacheDiffReport = {
      compareStatus: 'ok',
      category: 'normal_append',
      previousTurnId: 't_v012_prev',
      previousTurnIndex: 1,
      hitTokens: 2000,
      breakTokens: 0,
      cascadeTokens: 0,
      appendedTokens: 100,
      totalEstimatedTokens: 2100,
      estimatedHitRate: 0.9524,
      reportedHitRate: 0.8,
      hitRateDeltaPct: 0,
      zeroReadReason: null,
      breakPoint: null,
      segmentStatuses: ['hit', 'hit'],
      diffLines: [],
    };
    const abnormalDiff: TurnCacheDiffReport = {
      compareStatus: 'ok',
      category: 'l0_cold_mutation',
      previousTurnId: 't_v012_prev',
      previousTurnIndex: 1,
      hitTokens: 1200,
      breakTokens: 300,
      cascadeTokens: 800,
      appendedTokens: 0,
      totalEstimatedTokens: 2300,
      estimatedHitRate: 0.5217,
      reportedHitRate: 0.5,
      hitRateDeltaPct: -12.5,
      zeroReadReason: 'prefix_broken',
      breakPoint: {
        segmentIndex: 0,
        layer: 'L0_cold',
        label: 'L0 极冷前缀',
        subSection: '<constant_lore>',
        reason: 'L0 极冷前缀子段 <constant_lore> 发生变更，后续内容级联失效',
        breakTokens: 300,
        cascadeTokens: 800,
      },
      segmentStatuses: ['break', 'cascade'],
      diffLines: [
        { type: 'remove', text: '旧设定', oldLine: 2 },
        { type: 'add', text: '新设定', newLine: 2 },
      ],
    };
    const prevWindow = (globalThis as unknown as { window?: unknown }).window;
    try {
      delete (globalThis as unknown as { window?: unknown }).window;
      const markupNoWindow = renderToStaticMarkup(React.createElement(TurnInspectContent, {
        snapshot: renderSnapshot4,
        initialTab: 'cache',
        cacheDiff: abnormalDiff,
      }));
      assert.ok(markupNoWindow.includes('缓存前缀诊断'), 'S4: SSR 无 window 也必须渲染缓存诊断页签内容');
      for (const label of ['实报缓存命中率', '本地估算命中率', '实报命中率较上回', '估算命中 / 断层 / 级联 / 新增']) {
        assert.ok(markupNoWindow.includes(label), `S4: 缓存诊断页签必须直接展示四格指标「${label}」`);
      }
      assert.ok(!markupNoWindow.includes('<details'), 'S4: 缓存诊断页签不得默认折叠');

      (globalThis as unknown as { window?: unknown }).window = {
        matchMedia: (query: string) => ({
          matches: query.includes('min-width: 640px'),
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }),
      };
      const markupAbnormal = renderToStaticMarkup(React.createElement(TurnInspectContent, {
        snapshot: renderSnapshot4,
        initialTab: 'cache',
        cacheDiff: abnormalDiff,
      }));
      assert.ok(markupAbnormal.includes('缓存诊断'), 'S4: 必须渲染独立第 6 页签「缓存诊断」');
      assert.ok(markupAbnormal.includes('L0 极冷前缀变更'), 'S4: 异常冷区断层必须渲染分类标签');
      assert.ok(markupAbnormal.includes('&lt;constant_lore&gt;'), 'S4: 断层弹窗必须展示 subSection 定位');
      assert.ok(markupAbnormal.includes('旧设定') && markupAbnormal.includes('新设定'), 'S4: L0 断层必须渲染紧凑行级 Diff');
      assert.ok(!markupAbnormal.includes('<details'), 'S4: 缓存诊断页签直接展示完整内容，不再依赖 details 折叠');

      const markupHealthy = renderToStaticMarkup(React.createElement(TurnInspectContent, {
        snapshot: renderSnapshot4,
        initialTab: 'cache',
        cacheDiff: healthyDiff,
        writerContextWindowTokens: 2400,
      }));
      assert.ok(markupHealthy.includes('正常续写（前缀命中）'), 'S4: 健康续写必须渲染 normal_append 标签');
      assert.ok(markupHealthy.includes('已超过 85% 提醒线'), 'S4: 窗口占比 87.5% 必须显示 85% 提醒');
      for (const label of ['实报缓存命中率', '本地估算命中率', '实报命中率较上回', '估算命中 / 断层 / 级联 / 新增']) {
        assert.ok(markupHealthy.includes(label), `S4: 健康续写也必须直接展示四格指标「${label}」`);
      }
      assert.ok(!markupHealthy.includes('<details'), 'S4: 健康续写诊断卡也必须直接展示，不默认收起');
      assert.ok(markupHealthy.includes('全阶段耗时分布'), 'S4: 缓存诊断页签必须收拢全阶段耗时分布');

      const markupAlert95 = renderToStaticMarkup(React.createElement(TurnInspectContent, {
        snapshot: renderSnapshot4,
        initialTab: 'prompt',
        cacheDiff: healthyDiff,
        writerContextWindowTokens: 2200,
      }));
      assert.ok(markupAlert95.includes('已接近或超过设定窗口上限'), 'S4: 窗口占比 95.5% 必须显示 95% 告警');
      assert.ok(!markupAlert95.includes('缓存前缀诊断'), 'S4: 概览 prompt 页签不得堆叠缓存诊断卡');

      const markupNoCacheDiff = renderToStaticMarkup(React.createElement(TurnInspectContent, {
        snapshot: renderSnapshot4,
        initialTab: 'prompt',
        cacheDiff: null,
      }));
      assert.ok(!markupNoCacheDiff.includes('缓存前缀诊断'), 'S4: 概览 prompt 页签不得堆叠缓存诊断卡');
      assert.ok(
        markupNoCacheDiff.includes('耗时') && markupNoCacheDiff.includes('上下文估算与窗口'),
        'S4: 概览区必须保留 4 格摘要卡',
      );
    } finally {
      if (prevWindow === undefined) delete (globalThis as unknown as { window?: unknown }).window;
      else (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
  const copilotDrawerSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/web/components/CopilotDrawer.tsx'), 'utf8');
  assert.ok(
    copilotDrawerSource.includes("deep_probing: '正在多跳翻检旧卷与核对原稿…'"),
    'v0.12: Copilot 必须支持 deep_probing 状态文案',
  );
  assert.ok(
    copilotDrawerSource.includes('多跳取证：') && copilotDrawerSource.includes('deepProbeDegraded'),
    'v0.12: Copilot 元信息必须显示多跳取证统计与降级标记',
  );
  const webApiSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/web/api.ts'), 'utf8');
  assert.ok(
    webApiSource.includes('deep_probing') && webApiSource.includes('TurnCacheDiffReport') &&
      webApiSource.includes('writerContextWindowTokens'),
    'v0.12: 前端 API 类型必须同步 deep_probing 与缓存诊断字段',
  );
  const webStorageViolations: string[] = [];
  for (const fp of walkTsFiles(path.join(PROJECT_ROOT, 'src/web'))) {
    if (path.basename(fp) === 'logger.ts') continue;
    const content = fs.readFileSync(fp, 'utf8');
    if (/localStorage|sessionStorage|indexedDB/i.test(content)) {
      webStorageViolations.push(path.relative(PROJECT_ROOT, fp));
    }
  }
  assert.equal(
    webStorageViolations.length,
    0,
    `v0.12: 浏览器业务存储红线被触碰：\n${webStorageViolations.join('\n')}`,
  );

  // v0.13：全站术语统一、正则页去系统内置独立页签与折叠态、拖拽与全量草稿源码防线
  assert.equal(UI_DOMAIN_TERMS.textRules, '正则', 'v0.13: 术语表必须将 textRules 统一为「正则」');
  const forbiddenUiTerms = ['写作预设', '文本规则', '主笔上下文', '导演上下文', 'Pass 3 后台辅助'];
  const terminologyViolations: string[] = [];
  for (const fp of walkTsFiles(path.join(PROJECT_ROOT, 'src/web'))) {
    const content = fs.readFileSync(fp, 'utf8');
    for (const term of forbiddenUiTerms) {
      if (content.includes(term)) terminologyViolations.push(`${path.relative(PROJECT_ROOT, fp)} → ${term}`);
    }
  }
  assert.equal(
    terminologyViolations.length,
    0,
    `v0.13: 前端可见术语尚未统一：\n${terminologyViolations.join('\n')}`,
  );
  assert.ok(
    rulesSource.includes('系统内置正则（只读，全局生效') &&
      rulesSource.includes('builtinGroupExpanded') &&
      !rulesSource.includes("['builtin', '系统内置']") &&
      !rulesSource.includes('新增写入目标') &&
      rulesSource.includes("filterTier !== 'all'"),
    'v0.13: 正则页必须移除系统内置独立页签与新增写入目标，系统内置必须默认折叠且仅在可写页签展示新增/模板',
  );
  const dragHookSource = fs.readFileSync(
    path.join(PROJECT_ROOT, 'src/web/components/useDragReorder.ts'),
    'utf8',
  );
  assert.ok(
    dragHookSource.includes('altKey') && dragHookSource.includes('dataTransfer') && dragHookSource.includes('data-drag-over'),
    'v0.13: useDragReorder 必须支持 HTML5 拖拽与 Alt+方向键键盘排序',
  );
  const presetsSource13 = fs.readFileSync(
    path.join(PROJECT_ROOT, 'src/web/components/PresetsWorkspace.tsx'),
    'utf8',
  );
  assert.ok(
    presetsSource13.includes("pipelineView === 'writer' &&") &&
      presetsSource13.includes('handleSaveAllDrafts') &&
      presetsSource13.includes('有未保存修改（') &&
      presetsSource13.includes('保存并继续'),
    'v0.13: PresetsWorkspace 必须落实正文主笔视图限定与全量草稿保存条',
  );
  assert.ok(
    presetsSource13.includes('cadencePromptsDraft') &&
      presetsSource13.includes('draftModuleStates') &&
      presetsSource13.includes('useDragReorder') &&
      presetsSource13.includes('当前预设有未保存修改'),
    'v0.13: PresetsWorkspace 必须实现规格/开关/排序全量草稿与未保存确认',
  );
  const wpConfigSource13 = fs.readFileSync(
    path.join(PROJECT_ROOT, 'src/web/components/WorldPackConfigPanel.tsx'),
    'utf8',
  );
  assert.ok(
    !wpConfigSource13.includes('保存排序') &&
      !wpConfigSource13.includes('放弃排序修改') &&
      wpConfigSource13.includes('开场白顺序有未保存修改') &&
      wpConfigSource13.includes('useDragReorder') &&
      wpConfigSource13.includes('≡'),
    'v0.13: 开场白列表必须保留 ≡ 拖拽排序，但重复行内保存条必须移除并直达统一底栏',
  );
  const wpStudioSource13 = fs.readFileSync(
    path.join(PROJECT_ROOT, 'src/web/components/WorldPackStudio.tsx'),
    'utf8',
  );
  assert.ok(
    wpStudioSource13.includes('openingOrderDraft') &&
      wpStudioSource13.includes('handleSaveOpeningOrder') &&
      wpStudioSource13.includes('ensureOpeningOrderResolved') &&
      wpStudioSource13.includes('openingOrderDirty') &&
      wpStudioSource13.includes('保存排序并继续') &&
      wpStudioSource13.includes('放弃排序并继续') &&
      wpStudioSource13.includes("title: '放弃未保存修改？'"),
    'v0.13: WorldPackStudio 必须将开场白排序纳入统一底栏草稿、确认弹窗与保存/放弃后继续',
  );
  const sandboxDrawerSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/web/components/SandboxDrawer.tsx'), 'utf8');
  assert.ok(sandboxDrawerSource.includes('外观与界面'), 'R-13: 隐藏页签空态必须指向外观与界面');
  assert.equal(sandboxDrawerSource.includes('作品配置 → 界面与显示'), false, 'R-13: 隐藏页签空态不得残留旧作品配置入口');

  // R3（v0.11）：开局预览继承/覆盖纯函数 + 三层文本规则去重合并统计
  const regionMeta: WorldPackMeta = {
    ...dummyMeta,
    capabilities: { ...dummyMeta.capabilities, regions: true },
    regions: [
      { id: 'reg_a', name: '下城九区', aliases: ['下城区'] },
      { id: 'reg_b', name: '浮空塔' },
    ],
  };
  const inheritedPreview = resolveEffectiveOpeningPreview({
    meta: regionMeta,
    initialState: testState,
    opening: {
      id: 'op_inherit',
      title: '默认承接',
      description: '继承初始地点与天气',
      content: '正文',
    },
  });
  assert.equal(inheritedPreview.locationSource, 'inherited');
  assert.equal(inheritedPreview.weatherSource, 'inherited');
  assert.equal(inheritedPreview.effectiveLocation, testState.world.location);
  const overridePreview = resolveEffectiveOpeningPreview({
    meta: regionMeta,
    initialState: testState,
    opening: {
      id: 'op_override',
      title: '覆写开局',
      description: '覆写地点与天气',
      content: '正文',
      initialLocation: '浮空塔·云端回廊',
      initialWeather: '极光夜',
    },
  });
  assert.equal(overridePreview.locationSource, 'override');
  assert.equal(overridePreview.weatherSource, 'override');
  assert.equal(overridePreview.effectiveLocation, '浮空塔·云端回廊');
  assert.equal(overridePreview.effectiveWeather, '极光夜');
  assert.equal(overridePreview.resolvedRegion, '浮空塔');
  assert.equal(overridePreview.regionMatched, true);

  const ruleInspection = inspectMergedTextRules(
    [
      { id: 'r_dup', name: '全局版', scope: 'on_store', pattern: 'a', replacement: 'g', flags: 'g', order: 10, enabled: true },
      { id: 'r_keep', name: '全局保留', scope: 'for_prompt', pattern: 'b', replacement: 'p', flags: 'g', order: 20, enabled: true },
    ],
    [
      { id: 'r_preset_off', name: '预设停用', scope: 'for_prompt', pattern: 'c', replacement: 'x', flags: 'g', order: 30, enabled: false },
    ],
    [
      { id: 'r_dup', name: '作品停用覆盖', scope: 'on_store', pattern: 'a', replacement: 'w', flags: 'g', order: 10, enabled: false },
      { id: 'r_wp_only', name: '作品生效', scope: 'for_display', pattern: 'd', replacement: 'w2', flags: 'g', order: 40, enabled: true },
    ],
  );
  const dupGlobalEntry = ruleInspection.tierEntries.find((e) => e.tier === 'global' && e.rule.id === 'r_dup');
  const dupWpEntry = ruleInspection.tierEntries.find((e) => e.tier === 'worldpack' && e.rule.id === 'r_dup');
  assert.equal(dupGlobalEntry?.status, 'overridden', 'R3: 同 ID 高层全局规则必须被作品规则标记为 overridden');
  assert.equal(dupGlobalEntry?.overriddenByTier, 'worldpack');
  assert.equal(dupWpEntry?.status, 'disabled', 'R3: 同 ID 下层禁用规则必须正确压制并标为 disabled');
  assert.equal(
    ruleInspection.effectiveEnabledCount,
    ruleInspection.effectiveRules.filter((r) => r.enabled).length,
    'R3: 有效启用规则总数必须去重而非简单三层相加',
  );
  assert.ok(ruleInspection.effectiveRules.some((r) => r.id === 'r_keep' && r.enabled));
  assert.ok(ruleInspection.effectiveRules.some((r) => r.id === 'r_wp_only' && r.enabled));
  assert.equal(ruleInspection.effectiveRules.some((r) => r.id === 'r_dup' && r.enabled), false);

  const sdkGuide = fs.readFileSync(path.join(PROJECT_ROOT, 'docs/guides/自定义UI面板SDK开发指南.md'), 'utf8');
  for (const container of ['主角指标', '人物指标', '势力指标', 'kv_map', 'metric_map', 'item_list', 'worldEntities']) {
    assert.ok(sdkGuide.includes(container), `R4: SDK 指南缺少容器 ${container}`);
  }
  assert.ok(sdkGuide.includes('referenceTimeline: false') && sdkGuide.includes('轻量文本账本'));
  for (const statePath of [
    "state.worldEntities['faction:' + name].metrics[key]",
    'state.modules[moduleId].entries[key]',
    'state.modules[moduleId].values[key]',
    'state.modules[moduleId].items',
  ]) {
    assert.ok(sdkGuide.includes(statePath), `R-12: SDK 指南必须写明真实状态读取路径 ${statePath}`);
  }
  assert.equal(sdkGuide.includes('MODULE_UPDATED(moduleId, op, key, delta/setValue)'), false, 'R-12: SDK 指南不得保留错误 MODULE_UPDATED 签名');
  assert.equal((sdkGuide.match(/^## 三、/gm) || []).length, 1, 'R-12: SDK 指南不得出现重复的三级标题');
  assert.ok(sdkGuide.includes('## 四、七类状态容器选型表'), 'R-12: 七类状态容器选型表编号必须修正');
  assert.ok(sdkGuide.includes('## 五、最小完整示例'), 'R-12: 最小完整示例编号必须修正');
  const guideExamples = [...sdkGuide.matchAll(/```html\s*\n([\s\S]*?)```/g)]
    .map((match) => match[1])
    .filter((html) => html.includes('data-widget-example='));
  assert.equal(guideExamples.length, 2, 'R4: 应提取两个最小完整微件范例');
  for (const htmlBundle of guideExamples) {
    const exampleDoc = compileSandboxWidgetSrcDoc({ htmlBundle, channelId: 'ch_r4_guide', initialSnapshot: snap, slot: 'sidebar_tab' });
    assert.ok(exampleDoc.includes(DREAMFORGE_WIDGET_PROTOCOL));
    assert.ok(exampleDoc.includes("emitStateEvents: function") && exampleDoc.includes("stageTurnPayload: function") && exampleDoc.includes("submitAction: function"));
  }
  const exampleB = guideExamples.find((html) => html.includes('data-widget-example="turn-action"'));
  assert.ok(exampleB, 'R-12: 必须能定位暂存并直发示例 B');
  const basePatchStart = exampleB.indexOf('function basePatch()');
  const basePatchEnd = exampleB.indexOf("document.getElementById('stage')", basePatchStart);
  assert.ok(basePatchStart >= 0 && basePatchEnd > basePatchStart, 'R-12: 示例 B 必须提取独立 basePatch');
  assert.equal(exampleB.slice(basePatchStart, basePatchEnd).includes('overwriteText'), false, 'R-12: basePatch 不得携带 overwriteText');
  assert.ok(exampleB.includes('stageTurnPayload({ ...basePatch(), overwriteText: false })'), 'R-12: overwriteText 只能传给 stageTurnPayload');
  assert.ok(exampleB.includes('submitAction(basePatch())'), 'R-12: submitAction 必须接收不含 overwriteText 的 basePatch');
  assert.doesNotMatch(exampleB, /submitAction\([^)]*overwriteText/, 'R-12: submitAction 不得接收 overwriteText');
  console.log('✅ R4 侧边栏切片隔离、隐藏页签、冷启动、术语、折叠定位与 SDK 指南编译通过！\n');

  verifyM21DirectSliceBaseline(r4Base, testState);
  verifyM20PureSliceBaseline(r4Base, quickEntity62);
  const m20Root = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamforge-m2-0-'));
  let m20Context: M20AppContext | undefined;
  try {
    const m20WorldPackId = 'm2_0_baseline';
    const m20Meta: WorldPackMeta = {
      ...structuredClone(r4Base),
      id: m20WorldPackId,
      title: 'M2-0 切片等价性基线',
      tags: ['baseline'],
      capabilities: {
        ...r4Base.capabilities,
        worldEntities: { enabled: true, kinds: ['item'] },
      },
    };
    const m20InitialState: LiveWorldState = {
      ...structuredClone(testState),
      world: { ...testState.world, region: 'core' },
      protagonist: {
        ...testState.protagonist,
        rankTitle: '行者',
        health: '良好',
      },
      worldEntities: {
        'item:signal_beacon': {
          key: 'item:signal_beacon',
          name: '信号信标',
          kind: 'item',
          status: 'active',
          owner: testState.protagonist.name,
          summary: '主角持有的测试信标',
          createdTurnId: 'turn_seed',
          updatedTurnId: 'turn_seed',
        },
        'item:sealed_case': {
          key: 'item:sealed_case',
          name: '封存箱',
          kind: 'item',
          status: 'sealed',
          owner: '其他人物',
          summary: '其他人持有的测试箱子',
          createdTurnId: 'turn_seed',
          updatedTurnId: 'turn_seed',
        },
      },
    };
    const m20Store = new WorldPackStore(path.join(m20Root, 'worldpacks', `${m20WorldPackId}.worldpack.sqlite`));
    try {
      m20Store.writeBundle({
        meta: m20Meta,
        initialState: m20InitialState,
        openings: [{ id: 'op_m20', title: '基线开场', description: '隔离夹具', content: '基线开场正文。' }],
        entities: [],
        relations: [],
      });
    } finally {
      m20Store.close();
    }
    m20Context = createAppContext({
      savesDir: path.join(m20Root, 'saves'),
      worldPacksDir: path.join(m20Root, 'worldpacks'),
      presetsDir: path.join(m20Root, 'presets'),
      assetsDir: path.join(m20Root, 'assets'),
      tmpDir: path.join(m20Root, 'tmp'),
      aftermathQueue: new AftermathQueueManager(),
      coordinator: new SaveMutationCoordinator(),
      skipProcessHooks: true,
    });
    await verifyM20ApiBaseline(m20Context, m20WorldPackId, m20Meta);
  } finally {
    m20Context?.closeAll();
    fs.rmSync(m20Root, { recursive: true, force: true });
  }

  // ==================== 3. 验证《姜大人》WorldPack v3 已默认挂载古风黑金卷轴微件 ====================
  console.log('--- [3/5] 验证《姜大人》WorldPack v3 已持久化挂载古风黑金卷轴微件 ---');
  const jdStore = new WorldPackStore(path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite'));
  const jdMeta = jdStore.getMeta();
  jdStore.close();
  assert.ok(Array.isArray(jdMeta.uiExtensions) && jdMeta.uiExtensions.length >= 1, '《姜大人》应已挂载至少 1 个微件');
  const scrollExt = jdMeta.uiExtensions.find((e) => e.id === 'classic_scroll_panel');
  assert.ok(scrollExt && scrollExt.slot === 'sidebar_tab' && scrollExt.enabled !== false);
  console.log(`✅ [3/5] 《姜大人》已挂载侧栏微件「${scrollExt.title}」(${scrollExt.id})！\n`);

  // ==================== 4. 服务端 API 端到端验证 uiExtensions CRUD + DAG 回溯/Swipe + MD 导出 ====================
  console.log('--- [4/5] 启动测试服务端验证 WorldPack uiExtensions CRUD、DAG 状态投影与 MD 导出 ---');
  const testPort = 3798;
  const baseUrl = `http://127.0.0.1:${testPort}`;
  const tempWpId = `_verify_p4_intel_${Date.now()}`;
  const tempWpPath = path.join(WORLDPACKS_DIR, `${tempWpId}.worldpack.sqlite`);
  const tempWp = new WorldPackStore(tempWpPath);

  const demoMeta: WorldPackMeta = {
    ...dummyMeta,
    id: tempWpId,
    title: '霓虹暗线 · 现代情报终端 Demo',
    subtitle: 'Phase 4 沙盒微件端到端验证世界包',
    uiConfig: {
      themePreset: 'cyber_terminal',
      defaultColorMode: 'dark',
      coverAsset: 'asset:cover',
      ambientAsset: 'asset:ambient',
      regionAssets: { core: 'asset:region' },
      paletteOverrides: { accentPrimary: '#22d3ee' },
      sidebarLayout: {
        showAgeClock: true,
        showMetersInHeader: true,
        defaultDrawerOpen: true,
        hiddenSections: ['age', 'author:custom'],
        futurePanel: { density: 'compact' },
      },
    },
    textRules: r4Base.textRules,
    explicitSkills: [
      {
        id: 'signal_trace',
        label: '信号溯源',
        costMeterKey: 'credits',
        cost: 100,
        requiresTarget: true,
        targetPlaceholder: '锁定通讯目标',
        writerInstruction: '消耗 {cost} CR 溯源 {target} 真实坐标。',
        forbidInstruction: '未发动时禁止扣信用点。',
      },
    ],
    uiExtensions: [modernPhone, inlinePhone],
  };

  const demoInitState: LiveWorldState = {
    ...testState,
    world: { ...testState.world, location: '下城九区·旧港安全屋' },
    protagonist: { ...testState.protagonist, meters: { credits: 500 } },
    characters: {
      零号: {
        status: '活跃',
        role: '匿名黑客联络人',
        attitude: '谨慎合作',
        delta: '刚发来加密坐标',
        tier: 'core',
        cse: { core: '信奉数据与契约', adaptive: '与林栖有过两次靠谱交易', situational: '正在旧港中继站监视巡逻队' },
        directedStances: {},
        cseHistory: [],
      },
    },
  };

  const demoOpenings: WorldPackOpening[] = [
    {
      id: 'op_intel',
      title: '暗频来讯',
      description: '含 inline_widget <intel_phone> 标签的现代终端开场',
      content: sampleProse,
      initialLocation: '下城九区·旧港安全屋',
    },
  ];
  tempWp.writeBundle({
    meta: demoMeta,
    initialState: demoInitState,
    openings: demoOpenings,
    entities: [],
    relations: [],
  });
  tempWp.close();

  const tsxCli = path.join(PROJECT_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const serverProc = spawn(process.execPath, [tsxCli, 'src/server/index.ts'], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PORT: String(testPort) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let createdSaveId = '';
  try {
    await waitForHealth(baseUrl);

    let r4Persisted = demoMeta;
    for (const testCase of r4Cases) {
      const updated = await reqJson<{ meta: WorldPackMeta }>(`${baseUrl}/api/worldpacks/${tempWpId}/meta`, {
        method: 'PUT',
        body: JSON.stringify({
          uiConfig: {
            sidebarLayout: {
              ...(r4Persisted.uiConfig?.sidebarLayout || {}),
              ...testCase.patch,
            },
          },
        }),
      });
      r4Persisted = updated.meta;
      const reread = await reqJson<{ meta: WorldPackMeta }>(`${baseUrl}/api/worldpacks/${tempWpId}/meta`);
      assert.deepEqual(reread.meta.uiConfig?.sidebarLayout, updated.meta.uiConfig?.sidebarLayout);
      if (testCase.name === 'hiddenSections clear') {
        assert.deepEqual(reread.meta.uiConfig?.sidebarLayout?.hiddenSections, [], 'R4: 显式 [] 必须清空隐藏项');
      }
    }
    assert.equal(r4Persisted.uiConfig?.sidebarLayout?.showAgeClock, false);
    assert.equal(r4Persisted.uiConfig?.sidebarLayout?.showMetersInHeader, false);
    assert.equal(r4Persisted.uiConfig?.sidebarLayout?.defaultDrawerOpen, false);
    assert.deepEqual(r4Persisted.uiConfig?.sidebarLayout?.hiddenSections, ['overview', 'author:custom']);
    assert.deepEqual(r4Persisted.uiConfig?.sidebarLayout?.futurePanel, { density: 'compact' });
    assert.deepEqual(r4Persisted.uiExtensions, demoMeta.uiExtensions);
    assert.deepEqual(r4Persisted.textRules, demoMeta.textRules);
    assert.equal(r4Persisted.uiConfig?.coverAsset, 'asset:cover');
    assert.equal(r4Persisted.uiConfig?.ambientAsset, 'asset:ambient');
    assert.deepEqual(r4Persisted.uiConfig?.regionAssets, { core: 'asset:region' });
    console.log('✅ R4 四项 sidebarLayout 逐项 PUT 保存重读，并保留 false、[]、未知键、微件、规则与资产！\n');

    // 4.1 通过 PATCH /api/worldpacks/:id/meta 动态新增第 3 个微件并验证持久化
    const customWidget: WorldPackUiExtension = {
      id: 'custom_probe',
      slot: 'sidebar_tab',
      title: '探针面板',
      enabled: true,
      htmlBundle: '<div id="p">probe</div>',
    };
    const patched = await reqJson<{ meta: WorldPackMeta }>(`${baseUrl}/api/worldpacks/${tempWpId}/meta`, {
      method: 'PATCH',
      body: JSON.stringify({ uiExtensions: [modernPhone, inlinePhone, customWidget] }),
    });
    assert.equal(patched.meta.uiExtensions?.length, 3);

    // 4.2 创建存档，构造 2 个平行 Swipe 版本（不同信用点与地点），验证 checkout 原子切换状态
    const createdSave = await reqJson<{ meta: { id: string; headTurnId: string } }>(`${baseUrl}/api/saves`, {
      method: 'POST',
      body: JSON.stringify({ worldPackId: tempWpId, openingId: 'op_intel', title: 'P4 终端验证档' }),
    });
    createdSaveId = createdSave.meta.id;
    const rootTurnId = createdSave.meta.headTurnId;

    // 写入 Turn 1A (花费 100 CR 去往码头)，并从 root 分叉为独立存档后写入 Turn 1B (赚取 300 CR 留在安全屋)
    const directStore = new SaveStore(path.join(SAVES_DIR, `${createdSaveId}.sqlite`));
    const t1a = directStore.appendTurn({
      parentId: rootTurnId,
      userInput: '前往四号码头取货',
      actionIntent: { text: '前往四号码头取货' },
      proseText: '林栖潜入四号码头。<intel_phone sender="零号" channel="暗频 #09">货已到手，快撤！</intel_phone>',
      directorSheet: null,
      activatedLoreIds: [],
      metrics: { proseChars: 42 },
    });
    directStore.appendDomainEvents(t1a.id, [
      {
        payload: {
          type: 'CLOCK_ADVANCED',
          daysDelta: 1,
          newYearCrossed: false,
          eraDate: '2099-11-05',
          location: '下城九区·四号码头',
        },
        source: 'chronicler',
      },
      {
        payload: { type: 'METER_CHANGED', meterKey: 'credits', delta: -100, reason: '支付码头暗桩费' },
        source: 'chronicler',
      },
    ]);
    directStore.close();

    // 验证独立分叉 /api/saves/:id/fork 与双档物理隔离
    const forkedRes = await reqJson<{ newSaveId: string; detail: { state: LiveWorldState } }>(
      `${baseUrl}/api/saves/${createdSaveId}/fork`,
      { method: 'POST', body: JSON.stringify({ turnId: rootTurnId, title: 'P4 分叉独立档' }) },
    );
    const forkedSaveId = forkedRes.newSaveId;
    assert.equal(forkedRes.detail.state.protagonist.meters.credits, 500);

    const forkedDirectStore = new SaveStore(path.join(SAVES_DIR, `${forkedSaveId}.sqlite`));
    const t1b = forkedDirectStore.appendTurn({
      parentId: rootTurnId,
      userInput: '反向敲诈中间商',
      actionIntent: { text: '反向敲诈中间商' },
      proseText: '林栖反手截获了中间商的加密密钥，净赚三百信用点。',
      directorSheet: null,
      activatedLoreIds: [],
      metrics: { proseChars: 24 },
    });
    forkedDirectStore.appendDomainEvents(t1b.id, [
      {
        payload: {
          type: 'CLOCK_ADVANCED',
          daysDelta: 2,
          newYearCrossed: false,
          eraDate: '2099-11-06',
          location: '浮空塔·观景廊',
        },
        source: 'chronicler',
      },
      {
        payload: { type: 'METER_CHANGED', meterKey: 'credits', delta: 300, reason: '截获加密密钥赏金' },
        source: 'chronicler',
      },
    ]);
    forkedDirectStore.close();

    const detailForked = await reqJson<{ state: LiveWorldState }>(
      `${baseUrl}/api/saves/${forkedSaveId}`,
    );
    assert.equal(detailForked.state.protagonist.meters.credits, 800);
    assert.equal(detailForked.state.world.location, '浮空塔·观景廊');

    const detailMain = await reqJson<{ state: LiveWorldState }>(
      `${baseUrl}/api/saves/${createdSaveId}`,
    );
    assert.equal(detailMain.state.protagonist.meters.credits, 400);
    assert.equal(detailMain.state.world.location, '下城九区·四号码头');

    await reqJson(`${baseUrl}/api/saves/${forkedSaveId}`, { method: 'DELETE' });

    // 验证导出 Markdown 对 inline_widget 标签优雅降级
    const exportRes = await fetch(`${baseUrl}/api/saves/${createdSaveId}/export`);
    assert.equal(exportRes.status, 200);
    const exportMd = await exportRes.text();
    assert.ok(!exportMd.includes('<intel_phone'), '服务端导出 Markdown 不应残留 <intel_phone> 标签');
    assert.ok(exportMd.includes('货已到手，快撤！') && exportMd.includes('通讯终端来讯'));

    // 4.3 删除临时档
    await reqJson(`${baseUrl}/api/saves/${createdSaveId}`, { method: 'DELETE' });
    createdSaveId = '';
    console.log('✅ [4/5] WorldPack uiExtensions CRUD、DAG Swipe 原子投影与 Markdown 优雅降级全绿！\n');

    // ==================== 5. 总结静态校验 ====================
    console.log('--- [5/5] 核验独立工程结构与外部历史归档零污染 ---');
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, 'AGENTS.md')));
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, 'ARCHITECTURE.md')));
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, 'package.json')));
    const extPaths = getExternalPaths();
    if (fs.existsSync(extPaths.stArchiveDir)) {
      assert.ok(fs.existsSync(extPaths.stBuildDir), `外部归档 st_build 应完好: ${extPaths.stBuildDir}`);
      assert.ok(
        fs.existsSync(path.join(extPaths.stArchiveDir, 'ST产线原总纲与姜大人原著红线.md')),
        '外部归档 ST产线原总纲与姜大人原著红线.md 应完好',
      );
      console.log('✅ [5/5] 独立工程结构完好，且外部 ST 历史归档零污染！\n');
    } else {
      console.log('✅ [5/5] 独立工程结构完好（未挂载外部 ST 归档目录，跳过归档检查）！\n');
    }
  } finally {
    serverProc.kill();
    await new Promise((r) => setTimeout(r, 400));

    for (const ext of ['', '-wal', '-shm']) {
      await unlinkIfExistsWithRetry(tempWpPath + ext);
    }
    if (createdSaveId) {
      const sp = path.join(SAVES_DIR, `${createdSaveId}.sqlite`);
      for (const ext of ['', '-wal', '-shm']) {
        await unlinkIfExistsWithRetry(sp + ext);
      }
    }
  }

  console.log('🎉 Phase 4 全栈自动化验收套件（5/5）100% 通过！');
}

main().catch((err) => {
  console.error('❌ Phase 4 验收失败:', err);
  process.exit(1);
});
