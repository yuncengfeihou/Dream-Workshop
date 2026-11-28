import fs from 'node:fs';
import path from 'node:path';
import { WORLDPACKS_DIR } from '../../src/server/config.js';
import { WorldPackStore } from '../../src/server/db/worldpack.js';
import { lintWorldPack } from '../../src/shared/worldpack-linter.js';

async function main() {
  console.log('🔍 启动造梦工坊 WorldPack 静态契约体检...\n');
  if (!fs.existsSync(WORLDPACKS_DIR)) {
    console.log('⚠️ data/worldpacks 目录不存在，跳过检查。');
    return;
  }

  const files = fs
    .readdirSync(WORLDPACKS_DIR)
    .filter((f) => f.endsWith('.worldpack.sqlite'))
    .sort();

  if (files.length === 0) {
    console.log('⚠️ 未找到任何 .worldpack.sqlite 文件。');
    return;
  }

  let hasErrors = false;
  for (const file of files) {
    const fp = path.join(WORLDPACKS_DIR, file);
    const wp = new WorldPackStore(fp);
    try {
      const report = lintWorldPack({
        meta: wp.getMeta(),
        initialState: wp.getInitialState(),
        entities: wp.listEntities(),
        relations: wp.listRelations(),
        openings: wp.listOpenings(),
      });

      const status = report.ok ? '✅ PASS' : '❌ FAIL';
      console.log(
        `${status} [${report.worldPackId}] ${report.title} (${file}) — ` +
          `实体 ${report.stats.entities}（角色 ${report.stats.characters} / hidden ${report.stats.hiddenEntities}），` +
          `errors=${report.errors.length}, warnings=${report.warnings.length}, infos=${report.infos.length}`,
      );

      for (const e of report.errors) {
        console.log(`   [ERROR] ${e.code} (${e.targetId}): ${e.message}`);
      }
      for (const w of report.warnings) {
        console.log(`   [WARN]  ${w.code} (${w.targetId}): ${w.message}`);
      }
      for (const i of report.infos) {
        console.log(`   [INFO]  ${i.code} (${i.targetId}): ${i.message}`);
      }
      if (!report.ok) hasErrors = true;
    } finally {
      wp.close();
    }
    console.log('');
  }

  if (hasErrors) {
    console.error('❌ WorldPack 静态契约体检未通过，存在 error 级违例。');
    process.exit(1);
  }
  console.log('🎉 全部 WorldPack 静态契约体检通过（0 error）。');
}

main().catch((err) => {
  console.error('❌ 体检脚本异常：', err);
  process.exit(1);
});
