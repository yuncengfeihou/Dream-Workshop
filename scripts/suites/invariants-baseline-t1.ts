/**
 * T1 基础清洗/空正文占位回归块（从 verify-invariants.ts 主函数抽离，避免超大主函数触发 TS 控制流分析体积上限）。
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import type {
  LiveWorldState,
  PresetDocument,
  WorldPackMeta,
} from '../../src/shared/types.js';
import {
  applyTextRules,
  DEFAULT_GLOBAL_TEXT_RULES,
  mergeTextRules,
} from '../../src/shared/text-rules.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import type { WorldPackStore } from '../../src/server/db/worldpack.js';
import { assembleCopilotPrompt } from '../../src/server/engine/copilot-context.js';
import { runPass0Compiler, type CompiledTurnContext } from '../../src/server/engine/pass0-compiler.js';
import { assemblePass2WriterPrompt } from '../../src/server/engine/pass2-writer.js';
import type { PresetEngine } from '../../src/server/preset/preset-engine.js';

export async function runBaselineT1(params: {
  tmpDir: string;
  meta: WorldPackMeta;
  initState: LiveWorldState;
  wp: WorldPackStore;
  preset: PresetDocument;
  presetEngine: PresetEngine;
  compiled: CompiledTurnContext;
  openStores: Array<{ close: () => void }>;
}): Promise<void> {
  const { tmpDir, meta, initState, wp, preset, presetEngine, compiled, openStores } = params;
  const rules = mergeTextRules(DEFAULT_GLOBAL_TEXT_RULES);
  assert.equal(applyTextRules('<Thoughtchain>纯思维链未闭合', rules, 'on_store').trim(), '');
  assert.equal(applyTextRules('<think>只有思考</think>', rules, 'on_store').trim(), '');
  assert.equal(applyTextRules('她冷笑一声，转身离去。', rules, 'on_store').trim(), '她冷笑一声，转身离去。');

  const s = new SaveStore(path.join(tmpDir, 't1.sqlite'));
  openStores.push(s);
  try {
    const { rootTurn } = s.initNewSave({
      id: 't1', title: 't1', worldPackId: meta.id, presetId: preset.id,
      openingId: 'op_1', openingProse: '序幕文本', initialState: initState,
    });
    const emptyTurn = s.appendTurn({
      parentId: rootTurn.id, userInput: '试探提问', actionIntent: null,
      proseText: '', directorSheet: null, activatedLoreIds: [], metrics: {},
    });
    const compiledForT1 = await runPass0Compiler({
      worldPack: wp, meta, saveStore: s, state: initState,
      lineageTurns: [rootTurn, emptyTurn], actionIntent: { text: '继续' },
      l1WindowTurnIds: new Set([rootTurn.id, emptyTurn.id]),
      routerProviderOverride: 'local_graph_fts', queryRewriteModeOverride: 'off',
    });
    const prompt = assemblePass2WriterPrompt({
      meta, constantEntities: [], preset, presetEngine, state: initState,
      l2Volumes: [], windowTurns: [rootTurn, emptyTurn], compiled: compiledForT1,
      directorSheet: {
        generatedBy: 'turbo_deterministic', sceneSummary: 's', presentCharacters: ['沈砚'],
        beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
        skillDecision: { allowed: false, skillId: null, cost: 0 },
        antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 1200,
      },
      actionIntent: { text: '继续' },
    });
    const lastAssistant = prompt.messages.filter((m) => m.role === 'assistant').slice(-1)[0];
    assert(lastAssistant && Array.isArray(lastAssistant.content), '最后历史回回应带缓存锚点块');
    assert.equal(lastAssistant.content[0].text, '（本回正文为空）', 'T1: 历史空正文必须填充安全非空占位防 400');

    // v0.4.9 R3：第 0 回（序幕）空正文同样补安全占位，透视镜分段须与送模内容一致
    s.updateTurnProse(rootTurn.id, '');
    const emptyRoot = s.getTurn(rootTurn.id);
    assert(emptyRoot, 'T1: 第 0 回记录必须仍可读取');
    const prompt0 = assemblePass2WriterPrompt({
      meta, constantEntities: [], preset, presetEngine, state: initState,
      l2Volumes: [], windowTurns: [emptyRoot, emptyTurn], compiled: compiledForT1,
      directorSheet: {
        generatedBy: 'turbo_deterministic', sceneSummary: 's', presentCharacters: ['沈砚'],
        beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
        skillDecision: { allowed: false, skillId: null, cost: 0 },
        antiComplianceNotes: [], safetyNails: [], handoffHook: 'h', targetMinChars: 1200,
      },
      actionIntent: { text: '继续' },
    });
    const openingAssistant = prompt0.messages.find((m) => m.role === 'assistant');
    assert(openingAssistant && typeof openingAssistant.content === 'string');
    assert.equal(openingAssistant.content, '（本回正文为空）', 'T1: 第 0 回序幕空正文必须补安全占位防严格网关 400');
    const l1Seg0User = prompt0.promptSegments.find(
      (seg) => seg.layer === 'L1_window' && seg.turnIndex === 0 && seg.role === 'user',
    );
    const l1Seg0Assistant = prompt0.promptSegments.find(
      (seg) => seg.layer === 'L1_window' && seg.turnIndex === 0 && seg.role === 'assistant',
    );
    assert.equal(l1Seg0User?.content, '<session_start />', 'T1: 透视镜第 0 回 user 段必须为 <session_start />');
    assert.equal(l1Seg0Assistant?.content, '（本回正文为空）', 'T1: 透视镜第 0 回 assistant 段必须与送模占位一致');

    const copilotPrompt = assembleCopilotPrompt({
      meta, constantEntities: [], preset, state: initState, l2Volumes: [],
      windowTurns: [emptyRoot], compiled, history: [], question: '回看序幕',
    });
    const copilotSystem = copilotPrompt.systemBlocks.map((b) => b.text).join('\n');
    assert(
      copilotSystem.includes('<turn index="0" type="opening">\n<prose>\n（本回正文为空）\n</prose>\n</turn>'),
      'T1: Copilot 第 0 回空序幕必须同源补 XML 安全占位',
    );
    console.log('✅ T1 (A1) 清洗空正文规则 + 11字放行 + 历史空串安全占位 + 第0回序幕同源占位 PASSED');
  } finally {
    s.close();
  }
}
