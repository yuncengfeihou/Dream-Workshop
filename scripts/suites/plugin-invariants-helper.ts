/**
 * verify-invariants.ts 的 T84–T87 应用插件契约不变量测试组。
 * 抽离为独立模块以规避超大测试主函数触发 TypeScript 控制流分析体积上限。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActionIntent,
  LiveWorldState,
  PresetDocument,
  TurnRecord,
  WorldPackMeta,
} from '../../src/shared/types.js';
import { createAppContext } from '../../src/server/index.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { AftermathQueueManager } from '../../src/server/engine/aftermath-queue.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from '../../src/server/engine/entity-canonicalizer.js';
import { SaveMutationCoordinator } from '../../src/server/engine/orchestrator.js';
import { assemblePass2WriterPrompt } from '../../src/server/engine/pass2-writer.js';
import { buildWorldExtensionContextText } from '../../src/server/engine/context/user-state-validation.js';
import type { PresetEngine } from '../../src/server/preset/preset-engine.js';

export async function runPluginInvariantTests(params: {
  tmpDir: string;
  meta: WorldPackMeta;
  initState: LiveWorldState;
  preset: PresetDocument;
  presetEngine: PresetEngine;
  compiled: ReturnType<typeof import('../../src/server/engine/pass0-compiler.js').runPass0Compiler> extends Promise<infer T>
    ? T
    : never;
  openStores: Array<{ close: () => void }>;
}): Promise<void> {
  const { tmpDir, meta, initState, preset, presetEngine, compiled, openStores } = params;

  // ==================== T84: 插件上下文仅注入 L2；L0/L1 严格 0 字节 ====================
  {
    const t84States = [
      {
        pluginId: 'plugin_alpha',
        stateKey: 'blessing',
        value: { charges: 1 },
        promptText: '【插件祝福】下一次判定获得加护',
        expiresAfterTurnIndex: null,
        sourceTurnId: 't84_src',
        seq: 1,
      },
    ];
    const t84ActionIntent: ActionIntent = {
      text: '继续前进',
      extensionContexts: [
        { extensionId: 'plugin_alpha', title: '天象面板', content: '北方有雪。', source: 'application_plugin' },
        { extensionId: 'wp_widget_a', title: '卷轴', content: '微件文本。' },
      ],
    };
    const t84ExtText = buildWorldExtensionContextText({
      actionIntent: t84ActionIntent,
      stateBeforeStage4: initState,
      stagedEvents: [],
      wpMeta: meta,
      allEntities: [],
      charCanonicalizer: new EntityCanonicalizer({ entities: [], state: initState }),
      weCanonicalizer: new WorldEntityCanonicalizer({ entities: [], state: initState }),
      pluginStates: t84States,
    });
    assert.ok(t84ExtText.includes('【插件上下文·天象面板】'), 'T84: 应用插件上下文必须以【插件上下文·…】前缀进入扩展上下文');
    assert.ok(t84ExtText.includes('【扩展面板·卷轴】'), 'T84: 世界包微件上下文保持【扩展面板·…】前缀不变');
    assert.ok(t84ExtText.includes('【插件状态·plugin_alpha·blessing】'), 'T84: 插件投影状态 promptText 必须按【插件状态·…】渲染');

    const t84Turn0: TurnRecord = {
      id: 't84_0',
      parentId: null,
      turnIndex: 0,
      userInput: '',
      actionIntent: null,
      proseText: '北境风雪渐急。',
      proseVersion: 1,
      directorSheet: null,
      activatedLoreIds: [],
      metrics: {},
      options: [],
      guardrailAlerts: [],
      aftermathStatus: 'complete',
      createdAt: 1,
    };
    const t84Prompt = assemblePass2WriterPrompt({
      meta,
      constantEntities: [],
      preset,
      presetEngine,
      state: initState,
      l2Volumes: [],
      windowTurns: [t84Turn0],
      compiled,
      directorSheet: {
        generatedBy: 'turbo_deterministic',
        sceneSummary: 's',
        presentCharacters: ['沈砚'],
        beats: [{ act: 1, goal: 'g', tensionOrTwist: 't', characterAgendas: [] }],
        skillDecision: { allowed: false, skillId: null, cost: 0 },
        antiComplianceNotes: [],
        safetyNails: [],
        handoffHook: 'h',
        targetMinChars: 1200,
      },
      actionIntent: t84ActionIntent,
      worldExtensionContextText: t84ExtText,
    });
    const t84WithPlugin = t84Prompt.promptSegments.filter(
      (seg) => seg.content.includes('【插件祝福】') || seg.content.includes('北方有雪。'),
    );
    assert.ok(t84WithPlugin.length > 0, 'T84: 插件文本必须出现在 Prompt 分段中');
    assert.ok(
      t84WithPlugin.every((seg) => seg.layer === 'L2_hot'),
      'T84: 插件上下文/状态只允许出现在 L2_hot',
    );
    assert.ok(
      t84WithPlugin.some((seg) => seg.content.includes('<world_extension_context>')),
      'T84: 插件文本必须包裹在 <world_extension_context> 内',
    );
    const t84ColdOrWindow = t84Prompt.promptSegments.filter(
      (seg) =>
        seg.layer !== 'L2_hot' &&
        (seg.content.includes('【插件祝福】') ||
          seg.content.includes('【插件上下文·天象面板】') ||
          seg.content.includes('【插件状态·plugin_alpha·blessing】')),
    );
    assert.equal(t84ColdOrWindow.length, 0, 'T84: L0/L1 严禁出现任何插件文本');
    console.log('✅ T84 插件上下文仅注入 L2 + L0/L1 0 字节 + source 分流 PASSED');
  }

  // ==================== T85: 随机 turn_id 下按 turn_index 严格重放 + 到期不复活 + remove ====================
  {
    let s85: SaveStore | null = null;
    let root85: TurnRecord | null = null;
    let t1_85: TurnRecord | null = null;
    let t2_85: TurnRecord | null = null;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const candidatePath = path.join(tmpDir, `t85_${attempt}.sqlite`);
      const cand = new SaveStore(candidatePath);
      const init = cand.initNewSave({
        id: `t85_${attempt}`,
        title: 'T85',
        worldPackId: meta.id,
        presetId: preset.id,
        openingId: 'op_1',
        openingProse: '序幕。',
        initialState: initState,
      });
      const a1 = cand.appendTurn({
        parentId: init.rootTurn.id,
        userInput: '第1回',
        actionIntent: {
          text: '第1回',
          pluginStateOps: [
            {
              pluginId: 'p_order',
              stateKey: 'buff',
              op: 'set',
              value: { v: 1 },
              promptText: '永久祝福',
              expiresAfterTurnIndex: null,
            },
          ],
        },
        proseText: '第1回正文。',
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
      });
      const a2 = cand.appendTurn({
        parentId: a1.id,
        userInput: '第2回',
        actionIntent: {
          text: '第2回',
          pluginStateOps: [
            {
              pluginId: 'p_order',
              stateKey: 'buff',
              op: 'set',
              value: { v: 2 },
              promptText: '三回临时',
              expiresAfterTurnIndex: 3,
            },
          ],
        },
        proseText: '第2回正文。',
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
      });
      // 刻意保证 turn_id 字典序与 turn_index 顺序相反（a1.id > a2.id），验证绝不按 turn_id 排序
      if (a1.id > a2.id) {
        s85 = cand;
        root85 = init.rootTurn;
        t1_85 = a1;
        t2_85 = a2;
        break;
      }
      cand.close();
      fs.rmSync(candidatePath, { force: true });
    }
    assert.ok(s85 && root85 && t1_85 && t2_85, 'T85: 必须成功构造出 turn_id 字典序相反的测试存档');
    try {
      const stAt2 = s85!.projectPluginStatesAt(t2_85!.id, 2);
      const buffAt2 = stAt2.find((s) => s.pluginId === 'p_order' && s.stateKey === 'buff');
      assert.ok(buffAt2, 'T85: 第 2 回必须投影出后写临时值');
      assert.deepEqual(buffAt2!.value, { v: 2 }, 'T85: 必须按 turn_index 顺序由后写临时值覆盖永久值');
      assert.equal(buffAt2!.promptText, '三回临时');

      const stAt3 = s85!.projectPluginStatesAt(t2_85!.id, 3);
      assert.equal(
        stAt3.find((s) => s.stateKey === 'buff')?.promptText,
        '三回临时',
        'T85: expiresAfterTurnIndex=3 在第 3 回评估仍有效',
      );
      const stAt4 = s85!.projectPluginStatesAt(t2_85!.id, 4);
      assert.equal(
        stAt4.some((s) => s.pluginId === 'p_order' && s.stateKey === 'buff'),
        false,
        'T85: 临时值过期后必须消失，严禁复活此前被覆盖的永久值',
      );

      const t3_85 = s85!.appendTurn({
        parentId: t2_85!.id,
        userInput: '第3回',
        actionIntent: {
          text: '第3回',
          pluginStateOps: [{ pluginId: 'p_order', stateKey: 'buff', op: 'remove' }],
        },
        proseText: '第3回正文。',
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
      });
      const stAt3Turn = s85!.projectPluginStatesAt(t3_85.id);
      assert.equal(
        stAt3Turn.some((s) => s.pluginId === 'p_order' && s.stateKey === 'buff'),
        false,
        'T85: remove 后必须从投影中消失且不复活任何旧值',
      );
      const t4_85 = s85!.appendTurn({
        parentId: t3_85.id,
        userInput: '第4回',
        actionIntent: {
          text: '第4回',
          pluginStateOps: [
            { pluginId: 'p_order', stateKey: 'buff', op: 'set', value: { v: 4 }, promptText: '全新值', expiresAfterTurnIndex: null },
          ],
        },
        proseText: '第4回正文。',
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
      });
      const stAt4Turn = s85!.projectPluginStatesAt(t4_85.id);
      const buff4 = stAt4Turn.find((s) => s.pluginId === 'p_order' && s.stateKey === 'buff');
      assert.deepEqual(buff4?.value, { v: 4 }, 'T85: remove 后重新 set 必须以新值生效');
      assert.equal(buff4?.promptText, '全新值');

      const filtered85 = s85!.projectPluginStatesAt(t4_85.id, 4, {
        enabledPluginIds: new Set(['other_plugin']),
      });
      assert.equal(filtered85.length, 0, 'T85: enabledPluginIds 不含插件时必须投影为空');
      console.log('✅ T85 turn_index 严格重放（乱序 turn_id）+ 到期不复活 + remove + enabled 过滤 PASSED');
    } finally {
      s85!.close();
    }
  }

  // ==================== T86: attachment_revision 与 content/timeline revision 严格解耦 + stale 计算 ====================
  {
    const s86 = new SaveStore(path.join(tmpDir, 't86.sqlite'));
    openStores.push(s86);
    try {
      const init86 = s86.initNewSave({
        id: 't86',
        title: 'T86',
        worldPackId: meta.id,
        presetId: preset.id,
        openingId: 'op_1',
        openingProse: '序幕。',
        initialState: initState,
      });
      const t86 = s86.appendTurn({
        parentId: init86.rootTurn.id,
        userInput: '第1回',
        actionIntent: null,
        proseText: '初始正文。',
        directorSheet: null,
        activatedLoreIds: [],
        metrics: {},
      });
      const before86 = s86.getMeta();
      assert.equal(before86.attachmentRevision, 0, 'T86: 初始 attachmentRevision=0');

      const r1 = s86.upsertTurnAttachment({
        turnId: t86.id,
        pluginId: 'p_att',
        slotKey: 'slot-a',
        kind: 'markdown',
        invalidationPolicy: 'turn_bound',
        title: 'A1',
        textContent: '版本一',
        mediaFile: 'm_a1.bin',
        mediaBytes: 3,
      });
      assert.equal(r1.replaced, false);
      const afterAttach = s86.getMeta();
      assert.equal(afterAttach.attachmentRevision, before86.attachmentRevision + 1, 'T86: 写入附件仅递增 attachmentRevision');
      assert.equal(afterAttach.contentRevision, before86.contentRevision, 'T86: 写入附件不得改写 contentRevision');
      assert.equal(afterAttach.timelineRevision, before86.timelineRevision, 'T86: 写入附件不得改写 timelineRevision');

      const r2 = s86.upsertTurnAttachment({
        turnId: t86.id,
        pluginId: 'p_att',
        slotKey: 'slot-a',
        kind: 'markdown',
        invalidationPolicy: 'turn_bound',
        title: 'A2',
        textContent: '版本二',
        mediaFile: 'm_a2.bin',
        mediaBytes: 3,
      });
      assert.equal(r2.replaced, true, 'T86: 同 slotKey 必须原子替换');
      assert.equal(r2.replacedMediaFile, 'm_a1.bin', 'T86: 必须返回被替换旧媒体文件名供提交后删除');
      const listSlot = s86.listTurnAttachments({ turnId: t86.id, pluginId: 'p_att' });
      assert.equal(listSlot.length, 1, 'T86: 同 slotKey 替换后不得残留双份');
      assert.equal(listSlot[0].id, r2.attachment.id);
      assert.equal(s86.getMeta().attachmentRevision, before86.attachmentRevision + 2);

      const rProse = s86.upsertTurnAttachment({
        turnId: t86.id,
        pluginId: 'p_att',
        slotKey: 'slot-b',
        kind: 'markdown',
        invalidationPolicy: 'prose_bound',
        title: 'B',
        textContent: '正文绑定',
        expectedProseVersion: t86.proseVersion,
      });
      assert.equal(rProse.attachment.stale, false);
      let staleError: unknown = null;
      try {
        s86.upsertTurnAttachment({
          turnId: t86.id,
          pluginId: 'p_att',
          slotKey: 'slot-c',
          kind: 'markdown',
          invalidationPolicy: 'prose_bound',
          textContent: '过期写入',
          expectedProseVersion: t86.proseVersion + 5,
        });
      } catch (err) {
        staleError = err;
      }
      assert.ok(staleError && (staleError as { code?: string }).code === 'STALE_PROSE_VERSION', 'T86: prose 版本不匹配必须抛 STALE_PROSE_VERSION');

      const revBeforeProse = s86.getMeta();
      const updated86 = s86.updateTurnProse(t86.id, '改写后的正文。');
      assert.equal(updated86?.proseVersion, 2, 'T86: 正文编辑必须递增 proseVersion');
      const revAfterProse = s86.getMeta();
      assert.equal(revAfterProse.contentRevision, revBeforeProse.contentRevision + 1, 'T86: 正文编辑递增 contentRevision');
      assert.equal(revAfterProse.attachmentRevision, revBeforeProse.attachmentRevision, 'T86: 正文编辑不得改动 attachmentRevision');
      const afterEdit = s86.listTurnAttachments({ turnId: t86.id, pluginId: 'p_att' });
      assert.equal(afterEdit.find((a) => a.slotKey === 'slot-a')?.stale, false, 'T86: turn_bound 附件正文编辑后保持有效');
      assert.equal(afterEdit.find((a) => a.slotKey === 'slot-b')?.stale, true, 'T86: prose_bound 附件正文编辑后必须标 stale');

      const revBeforeDelete = s86.getMeta();
      const del = s86.deleteTurnAttachment(r2.attachment.id);
      assert.equal(del.deleted, true);
      assert.equal(del.mediaFile, 'm_a2.bin');
      const revAfterDelete = s86.getMeta();
      assert.equal(revAfterDelete.attachmentRevision, revBeforeDelete.attachmentRevision + 1, 'T86: 删除附件仅递增 attachmentRevision');
      assert.equal(revAfterDelete.contentRevision, revBeforeDelete.contentRevision, 'T86: 删除附件不得改写 contentRevision');
      assert.equal(s86.getTurnAttachment(r2.attachment.id), null);
      console.log('✅ T86 attachmentRevision 与 content/timeline 解耦 + slotKey 替换 + stale 计算 PASSED');
    } finally {
      s86.close();
    }
  }

  // ==================== T87: 分叉媒体独立、仅继承 <= targetTurn 附件与媒体文件互不影响 ====================
  {
    const root87 = path.join(tmpDir, 't87_root');
    const dirs87 = ['worldpacks', 'saves', 'presets', 'assets', 'tmp'].map((n) => path.join(root87, n));
    for (const d of dirs87) fs.mkdirSync(d, { recursive: true });
    const savesDir87 = dirs87[1];
    const saveId87 = 'sv_t87';
    const storePath87 = path.join(savesDir87, `${saveId87}.sqlite`);
    const mediaDir87 = path.join(savesDir87, `${saveId87}.media`);
    fs.mkdirSync(mediaDir87, { recursive: true });

    const s87 = new SaveStore(storePath87);
    const init87 = s87.initNewSave({
      id: saveId87,
      title: 'T87源档',
      worldPackId: meta.id,
      presetId: preset.id,
      openingId: 'op_1',
      openingProse: '序幕。',
      initialState: initState,
    });
    const t1_87 = s87.appendTurn({
      parentId: init87.rootTurn.id,
      userInput: '第1回',
      actionIntent: null,
      proseText: '第1回正文。',
      directorSheet: null,
      activatedLoreIds: [],
      metrics: {},
    });
    const t2_87 = s87.appendTurn({
      parentId: t1_87.id,
      userInput: '第2回',
      actionIntent: null,
      proseText: '第2回正文。',
      directorSheet: null,
      activatedLoreIds: [],
      metrics: {},
    });
    s87.upsertTurnAttachment({
      turnId: t1_87.id,
      pluginId: 'p_fork',
      slotKey: 'm1',
      kind: 'audio',
      invalidationPolicy: 'turn_bound',
      title: '第1回音频',
      mediaFile: 'm1.bin',
      mediaBytes: 6,
    });
    s87.upsertTurnAttachment({
      turnId: t2_87.id,
      pluginId: 'p_fork',
      slotKey: 'm2',
      kind: 'audio',
      invalidationPolicy: 'turn_bound',
      title: '第2回音频',
      mediaFile: 'm2.bin',
      mediaBytes: 6,
    });
    fs.writeFileSync(path.join(mediaDir87, 'm1.bin'), Buffer.from('M1DATA'));
    fs.writeFileSync(path.join(mediaDir87, 'm2.bin'), Buffer.from('M2DATA'));
    s87.close();

    const ctx87 = createAppContext({
      savesDir: savesDir87,
      worldPacksDir: dirs87[0],
      presetsDir: dirs87[2],
      assetsDir: dirs87[3],
      tmpDir: dirs87[4],
      personasPath: path.join(root87, 'personas.json'),
      aftermathQueue: new AftermathQueueManager(),
      coordinator: new SaveMutationCoordinator(),
      skipProcessHooks: true,
    });
    try {
      const forked87 = await ctx87.lifecycle.forkSave({
        rawSaveId: saveId87,
        turnId: t1_87.id,
        title: 'T87分叉档',
      });
      const newId87 = forked87.newSaveId;
      const forkedMediaDir87 = path.join(savesDir87, `${newId87}.media`);
      const forkedAttachments = forked87.newStore.listTurnAttachments();
      assert.equal(forkedAttachments.length, 1, 'T87: 从第 1 回分叉只继承 <= 1 回附件');
      assert.equal(forkedAttachments[0].turnId, t1_87.id);
      assert.equal(forkedAttachments[0].mediaFile, 'm1.bin');
      assert.equal(forkedAttachments.some((a) => a.mediaFile === 'm2.bin'), false, 'T87: 被截断的第 2 回媒体不得进入分叉档');
      assert.equal(fs.existsSync(path.join(forkedMediaDir87, 'm1.bin')), true, 'T87: 分叉档必须建立保留媒体副本/硬链接');
      assert.equal(fs.existsSync(path.join(forkedMediaDir87, 'm2.bin')), false, 'T87: 分叉档不得复制被截断的媒体');
      assert.equal(fs.readFileSync(path.join(forkedMediaDir87, 'm1.bin'), 'utf8'), 'M1DATA');

      fs.unlinkSync(path.join(forkedMediaDir87, 'm1.bin'));
      assert.equal(fs.readFileSync(path.join(mediaDir87, 'm1.bin'), 'utf8'), 'M1DATA', 'T87: 删除分叉媒体不得影响源档媒体');

      const forked87b = await ctx87.lifecycle.forkSave({
        rawSaveId: saveId87,
        turnId: t1_87.id,
        title: 'T87分叉档B',
      });
      const forkedMediaDirB = path.join(savesDir87, `${forked87b.newSaveId}.media`);
      fs.unlinkSync(path.join(mediaDir87, 'm1.bin'));
      assert.equal(
        fs.readFileSync(path.join(forkedMediaDirB, 'm1.bin'), 'utf8'),
        'M1DATA',
        'T87: 删除源档媒体不得影响分叉档媒体',
      );
      assert.equal(forked87.newStore.getMeta().id === saveId87, false, 'T87: 分叉存档库物理隔离');
      console.log('✅ T87 分叉仅继承 <=target 附件 + 媒体双侧独立 PASSED');
    } finally {
      await ctx87.closeAll();
    }
  }
}
