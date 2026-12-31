/**
 * 构建并缓存 Phase 5.1 双套千轮基准 SQLite 数据集（含真实 4096 维 Embedding）
 * 用法：pnpm exec tsx scripts/benchmarks/build-p5-datasets.ts [--force]
 */

import path from 'node:path';
import { WORLDPACKS_DIR } from '../../src/server/config.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import {
  buildAndPersist1000TurnSave,
  buildCanonHybrid1000Turns,
  buildStressSynthetic1000Turns,
  CANON_DB_PATH,
  STRESS_DB_PATH,
} from './lib/p5-dataset-lib.js';

async function main() {
  const forceRebuild = process.argv.includes('--force');
  const wpPath = path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite');
  const worldPack = new WorldPackStore(wpPath);

  try {
    const allEntities = worldPack.listEntities();
    console.log(`Loaded WorldPack: ${worldPack.getMeta().title} (${allEntities.length} entities)`);

    const stressTurns = buildStressSynthetic1000Turns();
    const resA = await buildAndPersist1000TurnSave({
      datasetName: 'stress_synthetic',
      dbPath: STRESS_DB_PATH,
      turns: stressTurns,
      worldPack,
      presetId: 'dreamforge-native',
      forceRebuild,
    });

    const canonTurns = buildCanonHybrid1000Turns(allEntities);
    const resB = await buildAndPersist1000TurnSave({
      datasetName: 'canon_hybrid',
      dbPath: CANON_DB_PATH,
      turns: canonTurns,
      worldPack,
      presetId: 'dreamforge-native',
      forceRebuild,
    });

    console.log('\n=== Dual 1,000-Turn Benchmark Datasets Ready ===');
    console.log('Dataset A (stress_synthetic):', resA);
    console.log('Dataset B (canon_hybrid)    :', resB);
  } finally {
    worldPack.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
