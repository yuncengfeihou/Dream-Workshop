import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { analyzeProseMetrics } from '../../src/shared/calendar.js';
import type { LiveWorldState, StoredDomainEvent, TurnRecord } from '../../src/shared/types.js';
import { invalidateEngineConfigCache, PRESETS_DIR, SAVES_DIR, WORLDPACKS_DIR } from '../../src/server/config.js';
import { SaveStore } from '../../src/server/db/save-store.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { AftermathQueueManager } from '../../src/server/engine/aftermath-queue.js';
import { executeTurnPipeline, SaveMutationCoordinator } from '../../src/server/engine/orchestrator.js';
import { PresetEngine } from '../../src/server/preset/preset-engine.js';

interface SourceSaveMeta {
  id: string;
  world_pack_id: string;
  preset_id: string;
  opening_id: string;
  head_turn_id: string;
  timeline_revision: number;
  content_revision: number;
  turn_count: number;
  prose_chars: number;
}

function readSaveMeta(dbPath: string): SourceSaveMeta | null {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare(`
      SELECT id, world_pack_id, preset_id, opening_id, head_turn_id, timeline_revision, content_revision,
        (SELECT COUNT(*) FROM turns) AS turn_count,
        (SELECT COALESCE(SUM(length(prose_text)), 0) FROM turns) AS prose_chars
      FROM save_meta LIMIT 1
    `).get();
    return row ? row as unknown as SourceSaveMeta : null;
  } finally {
    db.close();
  }
}

function findSourceSave(): { dbPath: string; meta: SourceSaveMeta } {
  if (!fs.existsSync(SAVES_DIR)) throw new Error(`未找到真实存档目录：${SAVES_DIR}`);
  const candidates = fs.readdirSync(SAVES_DIR)
    .filter((name) => name.endsWith('.sqlite'))
    .sort();
  let best: { dbPath: string; meta: SourceSaveMeta } | null = null;
  for (const name of candidates) {
    const dbPath = path.join(SAVES_DIR, name);
    try {
      const meta = readSaveMeta(dbPath);
      if (!meta) continue;
      if (!best || meta.turn_count < best.meta.turn_count ||
        (meta.turn_count === best.meta.turn_count && meta.prose_chars < best.meta.prose_chars)) {
        best = { dbPath, meta };
      }
    } catch {
      // 跳过非存档或已损坏文件，继续寻找可用热备源。
    }
  }
  if (!best) throw new Error('未找到可用于 VACUUM INTO 热备的真实存档');
  return best;
}

function vacuumIntoReadOnly(sourcePath: string, destPath: string): void {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
  const db = new DatabaseSync(sourcePath, { readOnly: true });
  try {
    const escaped = destPath.split("'").join("''");
    db.exec(`VACUUM INTO '${escaped}'`);
  } finally {
    db.close();
  }
}

async function main() {
  const source = findSourceSave();
  const sourceWorldPackPath = path.join(WORLDPACKS_DIR, `${source.meta.world_pack_id}.worldpack.sqlite`);
  if (!fs.existsSync(sourceWorldPackPath)) {
    throw new Error(`源存档引用的 WorldPack 不存在：${sourceWorldPackPath}`);
  }
  const sourcePresetEngine = new PresetEngine(PRESETS_DIR);
  const sourcePreset = sourcePresetEngine.get(source.meta.preset_id);
  if (!sourcePreset) throw new Error(`源存档引用的 Preset v4 不存在：${source.meta.preset_id}`);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'df-smoke-v010-'));
  const tempDirs = {
    saves: path.join(tempRoot, 'saves'),
    worldpacks: path.join(tempRoot, 'worldpacks'),
    presets: path.join(tempRoot, 'presets'),
    assets: path.join(tempRoot, 'assets'),
    tmp: path.join(tempRoot, 'tmp'),
  };
  for (const dir of Object.values(tempDirs)) fs.mkdirSync(dir, { recursive: true });

  const safeSaveId = source.meta.id.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/g, '_');
  const tempSavePath = path.join(tempDirs.saves, `${safeSaveId}.sqlite`);
  const tempWorldPackPath = path.join(tempDirs.worldpacks, `${source.meta.world_pack_id}.worldpack.sqlite`);
  let saveStore: SaveStore | null = null;
  let worldPack: WorldPackStore | null = null;

  console.log('🚀 开始造梦工坊 v0.10.0 隔离实机冒烟（真实存档只读 VACUUM INTO + 临时 data/）...\n');
  try {
    vacuumIntoReadOnly(source.dbPath, tempSavePath);
    vacuumIntoReadOnly(sourceWorldPackPath, tempWorldPackPath);
    const presetEngine = new PresetEngine(tempDirs.presets);
    presetEngine.save(sourcePreset);

    worldPack = new WorldPackStore(tempWorldPackPath);
    saveStore = new SaveStore(tempSavePath);
    const before = readSaveMeta(source.dbPath);
    assert.ok(before);
    const copiedBefore = saveStore.getMeta();
    assert.equal(copiedBefore.headTurnId, before.head_turn_id, '热备副本头回合必须与源存档一致');

    // 隔离冒烟单独提高逻辑模型超时，避免真实 Pass 3 被默认 180s 上限截断。
    process.env.LOGIC_TIMEOUT_MS = '600000';
    invalidateEngineConfigCache();

    let deltaCount = 0;
    const outcome: {
      turn?: TurnRecord;
      events?: StoredDomainEvent[];
      state?: LiveWorldState;
      droppedEventsCount?: number;
      optionsCount?: number;
    } = {};

    await executeTurnPipeline({
      worldPack,
      saveStore,
      presetEngine,
      actionIntent: { text: '我先观察周围，整理当前线索并继续推进。', directorMode: 'turbo' },
      routerProviderOverride: 'local_graph_fts',
      backgroundAftermath: false,
      coordinator: new SaveMutationCoordinator(),
      aftermathQueue: new AftermathQueueManager(),
      emit: (ev) => {
        if (ev.event === 'prose_delta') {
          deltaCount += 1;
        } else if (ev.event === 'prose_done') {
          outcome.turn = ev.data.turn;
          const metrics = analyzeProseMetrics(outcome.turn.proseText);
          console.log(`[Pass 2] 流式分片=${deltaCount} | 纯正文=${metrics.proseChars}字 | 首字=${outcome.turn.metrics.pass2FirstTokenMs}ms`);
        } else if (ev.event === 'aftermath_done') {
          outcome.events = ev.data.events;
          outcome.state = ev.data.state;
          outcome.droppedEventsCount = ev.data.droppedEventsCount ?? 0;
          outcome.optionsCount = ev.data.options.length;
          console.log(`[Pass 3] 事件=${outcome.events.length}条 | dropped=${outcome.droppedEventsCount} | 选项=${outcome.optionsCount}个`);
        }
      },
    });

    assert.ok(outcome.turn, 'Pass 2 必须完成并落盘');
    assert.ok(deltaCount > 0, 'Pass 2 必须产生真实流式分片');
    assert.ok(outcome.turn.proseText.trim().length > 0, 'Pass 2 正文不得为空');
    assert.ok(outcome.state, 'Pass 3 必须完成并回传状态');
    assert.equal(outcome.droppedEventsCount, 0, 'Pass 3 droppedEventsCount 必须为 0');
    assert.ok((outcome.optionsCount ?? 0) > 0, 'Pass 3 必须真实生成行动选项，不能以超时降级空壳通过');
    const floorMemory = saveStore.getFloorMemoryByTurnId(outcome.turn.id);
    assert.ok(floorMemory, 'Pass 3 必须落盘 FloorMemory');
    assert.notEqual(floorMemory.source, 'fallback_degraded', 'Pass 3 不得以 fallback_degraded 冒充真实场记闭合');
    assert.ok(saveStore.getLineageTurnIds(outcome.turn.id).length >= 1, '临时副本必须形成完整线性血统');

    const after = readSaveMeta(source.dbPath);
    assert.ok(after);
    assert.equal(after.head_turn_id, before.head_turn_id, '真实源存档头回合不得被隔离冒烟修改');
    assert.equal(after.timeline_revision, before.timeline_revision, '真实源存档时间线版本不得变化');
    assert.equal(after.content_revision, before.content_revision, '真实源存档内容版本不得变化');

    console.log('\n🎉 v0.10.0 隔离实机冒烟通过：主笔流式闭合、场记落盘、真实源存档零修改。');
  } finally {
    saveStore?.close();
    worldPack?.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ 隔离冒烟失败:', err);
  process.exit(1);
});
