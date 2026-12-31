import fs from 'node:fs';
import path from 'node:path';
import { SAVE_APPLICATION_ID, SAVE_SCHEMA_VERSION } from '../../src/server/db/schema-version.js';
import { CANON_DB_PATH, STRESS_DB_PATH } from '../benchmarks/lib/p5-dataset-lib.js';
import { R2_REALISTIC_DB_PATH } from '../benchmarks/lib/p5-r2-dataset-lib.js';

// Header only: avoid opening SaveStore, creating a missing DB, or touching SQLite sidecars.
function versionOf(file: string): number | string {
  if (!fs.existsSync(file)) return '缺少文件';
  if (fs.existsSync(file + '-journal') || (fs.existsSync(file + '-wal') && fs.statSync(file + '-wal').size)) {
    return '存在事务日志，请在数据库正常关闭后复查';
  }
  const fd = fs.openSync(file, 'r');
  try {
    const header = Buffer.alloc(100);
    if (fs.readSync(fd, header, 0, 100, 0) !== 100 || header.toString('ascii', 0, 16) !== 'SQLite format 3\0') {
      return 'SQLite 文件头无效';
    }
    if (header.readInt32BE(68) !== SAVE_APPLICATION_ID) {
      return `application_id=${header.readInt32BE(68)} 非正式存档，user_version=${header.readInt32BE(60)}`;
    }
    return header.readInt32BE(60); // PRAGMA user_version, big-endian
  } finally {
    fs.closeSync(fd);
  }
}

for (const [file, usage] of [
  [STRESS_DB_PATH, 'test:phase5 / test:quick'],
  [CANON_DB_PATH, '千轮混合基准'],
  [R2_REALISTIC_DB_PATH, 'bench:exams / bench:r2'],
]) {
  const version = versionOf(file);
  console.log(`${path.basename(file)} (${usage}) 读取 ${version}，要求 ${SAVE_SCHEMA_VERSION}`);
  if (version !== SAVE_SCHEMA_VERSION) process.exitCode = 1;
}
if (process.exitCode) console.error('未修改文件。请按 docs/README.md 确认所需库及重建条件，勿直接修改版本号。');
