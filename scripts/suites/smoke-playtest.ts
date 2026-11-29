import fs from 'node:fs';
import path from 'node:path';
import { analyzeProseMetrics } from '../../src/shared/calendar.js';
import type { ActionIntent, LiveWorldState, StoredDomainEvent, TurnRecord } from '../../src/shared/types.js';
import { SAVES_DIR, WORLDPACKS_DIR } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { executeTurnPipeline } from '../../src/server/engine/orchestrator.js';
import { PresetEngine } from '../../src/server/preset/preset-engine.js';

async function main() {
  const wpPath = path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite');
  const wp = new WorldPackStore(wpPath);
  const wpMeta = wp.getMeta();
  const presetEngine = new PresetEngine();
  const openings = wp.listOpenings();
  const saveId = `_smoke_test_${Date.now()}`;
  const savePath = path.join(SAVES_DIR, `${saveId}.sqlite`);
  const store = new SaveStore(savePath);

  console.log('🚀 开始「造梦工坊 v0.6.0」极速两段式端到端实机冒烟测试...\n');

  try {
    const init = store.initNewSave({
      id: saveId,
      title: '自动化压测临时档',
      worldPackId: wpMeta.id,
      presetId: 'mirror-daan',
      openingId: openings[0].id,
      openingProse: openings[0].content,
      initialState: wp.getInitialState(),
    });
    console.log(
      `✅ 存档初始化成功 | Root=${init.rootTurn.id} | 初始积分=${store.projectStateAt(undefined, wpMeta).protagonist.meters.points}`,
    );

    const runOne = async (label: string, actionIntent: ActionIntent) => {
      console.log(`\n==================== ${label} ====================`);
      let turn: TurnRecord | null = null;
      let events: StoredDomainEvent[] = [];
      let stateAfter: LiveWorldState | null = null;
      let alerts: Array<{ label: string; score: number }> = [];
      let optionsCount = 0;
      let deltaCount = 0;
      let droppedEventsCount = 0;

      await executeTurnPipeline({
        worldPack: wp,
        saveStore: store,
        presetEngine,
        actionIntent,
        emit: (ev) => {
          if (ev.event === 'pass0_done') {
            console.log(
              `[Pass 0] mode=${ev.data.mode} | ${ev.data.latencyMs}ms | 激活档案=${ev.data.activatedLore.length} (${ev.data.activatedLore.slice(0, 5).join(', ')}) | 召回记忆=${ev.data.recalledMemories} | 未决=${ev.data.activeOpenLoops}`,
            );
          } else if (ev.event === 'pass1_done') {
            console.log(
              `[Pass 1] mode=${ev.data.directorMode} | ${ev.data.latencyMs}ms | skillAllowed=${ev.data.directorSheet.skillDecision.allowed}`,
            );
          } else if (ev.event === 'prose_delta') {
            deltaCount += 1;
          } else if (ev.event === 'prose_done') {
            turn = ev.data.turn;
            const m = analyzeProseMetrics(turn.proseText);
            console.log(
              `[Pass 2] Writer 完成 | 流式分片=${deltaCount} | 首字=${turn.metrics.pass2FirstTokenMs}ms | 总耗时=${turn.metrics.pass2WriterMs}ms`,
            );
            console.log(
              `         纯正文=${m.proseChars}字 | 台词数=${m.dialogueCount} | 台词中位=${m.dialogueMedianChars}字 | 去冒号率=${Math.round(m.noColonRate * 100)}%`,
            );
            console.log(
              `         Tokens: in=${turn.metrics.writerInputTokens} | cacheRead=${turn.metrics.writerCacheReadTokens} | cacheCreate=${turn.metrics.writerCacheCreateTokens} | out=${turn.metrics.writerOutputTokens} | l0Cold=${turn.metrics.layerSummary?.l0ColdEstTokens ?? 0}`,
            );
          } else if (ev.event === 'aftermath_done') {
            events = ev.data.events;
            stateAfter = ev.data.state;
            alerts = ev.data.guardrailAlerts;
            optionsCount = ev.data.options.length;
            droppedEventsCount = ev.data.droppedEventsCount ?? 0;
            console.log(
              `[Pass 3] 异步收尾完成 | 事件=${events.length}条 | dropped=${droppedEventsCount} | 选项=${optionsCount}个 | 护栏=${alerts.length}条 | 积分=${stateAfter.protagonist.meters.points} | OpenLoops=${stateAfter.openLoops.length}`,
            );
          }
        },
      });
      if (droppedEventsCount !== 0) {
        throw new Error(`${label} droppedEventsCount 断言失败：期望 0，实际 ${droppedEventsCount}`);
      }
      return { turn: turn!, events, stateAfter: stateAfter!, droppedEventsCount };
    };

    const r1 = await runOne('R1 · 显式技能(-1分) + 试探同伴反顺从', {
      text: '我放下茶盏，神色微淡地劝纪铮：“明日林氏若真要压价，咱们不如先退一步让出三成徽墨份额，别急着在书斋街跟地头蛇硬碰硬。”同时我在心里默念，花1积分发动【心声吃瓜】听听纪铮此刻心里究竟在想什么。',
      explicitSkill: { skillId: 'mind_read', targetName: '纪铮' },
    });

    if (r1.stateAfter.protagonist.meters.points !== 2) {
      throw new Error(`R1 积分断言失败：期望 2，实际 ${r1.stateAfter.protagonist.meters.points}`);
    }
    console.log('✅ R1 积分精准扣减校验通过 (3 → 2)');

    const r2 = await runOne('R2 · 无名场景入场 + 防擅自扣分 + 前缀缓存', {
      text: '次日雨歇，我戴上白纱幕篱乘素轿前往书斋街自家铺子查账，让纪铮同去压阵。我在脑海里唤了一声统子，让它免费替我留意一下对面街口有没有原著熟面孔出没。',
    });

    if (r2.stateAfter.protagonist.meters.points !== 2) {
      throw new Error(`R2 防擅自扣分断言失败：期望保持 2，实际 ${r2.stateAfter.protagonist.meters.points}`);
    }
    console.log('✅ R2 严禁擅自扣分校验通过 (保持 2)');

    const r1L0 = r1.turn.metrics.layerSummary?.l0ColdEstTokens ?? 0;
    const r2L0 = r2.turn.metrics.layerSummary?.l0ColdEstTokens ?? 0;
    if (r1L0 <= 0 || r1L0 !== r2L0) {
      throw new Error(`L0 冷前缀稳定性断言失败：R1=${r1L0}, R2=${r2L0}`);
    }
    console.log(
      `✅ L0 冷前缀稳定性校验通过 (R1=${r1L0} tok === R2=${r2L0} tok | R2 cacheRead=${r2.turn.metrics.writerCacheReadTokens})`,
    );

    const forkTmp = `${savePath}.fork.tmp`;
    store.vacuumInto(forkTmp);
    const forkStore = new SaveStore(forkTmp);
    const { meta: forkMeta } = forkStore.configureForkedClone({
      newSaveId: 'fork_smoke_1',
      title: '平行线测试',
      targetTurnId: r1.turn.id,
      sourceSaveId: store.getMeta().id,
      sourceTitle: store.getMeta().title,
    });
    const stateAtFork = forkStore.projectStateAt(forkMeta.headTurnId, wpMeta);
    console.log(`✅ 从 R1 分叉成功 (${forkMeta.title}) | 分叉点积分=${stateAtFork.protagonist.meters.points}`);

    const deductEv = r1.events.find((e) => e.payload.type === 'METER_CHANGED' && e.payload.delta < 0);
    if (deductEv) {
      forkStore.toggleEventEnabled(deductEv.id, false);
      const afterToggle = forkStore.projectStateAt(forkMeta.headTurnId, wpMeta);
      if (afterToggle.protagonist.meters.points !== 3) {
        throw new Error(`软撤销校验失败：期望 3，实际 ${afterToggle.protagonist.meters.points}`);
      }
      const sourceUnchanged = store.projectStateAt(r1.turn.id, wpMeta);
      if (sourceUnchanged.protagonist.meters.points !== 2) {
        throw new Error(`分叉隔离失败：源档积分意外变化为 ${sourceUnchanged.protagonist.meters.points}`);
      }
      console.log('✅ 分叉库软撤销后积分瞬间恢复 3 且源档保持 2（物理隔离）');
    }
    forkStore.close();
    for (const ext of ['', '-wal', '-shm']) {
      if (fs.existsSync(forkTmp + ext)) fs.unlinkSync(forkTmp + ext);
    }

    console.log('\n🎉 造梦工坊 v0.4.3 冒烟压测通过！');
  } finally {
    store.close();
    wp.close();
    for (const ext of ['', '-wal', '-shm']) {
      if (fs.existsSync(savePath + ext)) fs.unlinkSync(savePath + ext);
    }
  }
}

main().catch((err) => {
  console.error('❌ 压测失败:', err);
  process.exit(1);
});
