/**
 * 构建并缓存 Phase 5 Round 2 高逼真千轮基准 SQLite 数据集（含 4096 维真实向量 + turns_prose_fts 原文索引 + 165 卷 6→12 L2）
 * 用法：pnpm exec tsx scripts/benchmarks/build-p5-r2-dataset.ts [--force]
 */

import path from 'node:path';
import { WORLDPACKS_DIR } from '../../src/server/config.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { buildAndPersistR2Save } from './lib/p5-r2-dataset-lib.js';

async function main() {
  const forceRebuild = process.argv.includes('--force');
  const wpPath = path.join(WORLDPACKS_DIR, 'jiang_daren.worldpack.sqlite');
  const worldPack = new WorldPackStore(wpPath);
  try {
    const res = await buildAndPersistR2Save({
      worldPack,
      presetId: 'dreamforge-native',
      forceRebuild,
    });
    console.log('\n=== Phase 5 Round 2 Realistic 1000-Turn Dataset Ready ===');
    console.log(res);
  } finally {
    worldPack.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
