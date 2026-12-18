import type { DatabaseSync } from 'node:sqlite';

/**
 * SQLite 结构版本守卫（PRAGMA user_version）。
 *
 * 项目铁律：自用迭代项目，**不做向后兼容、不写 ALTER TABLE 迁移**。
 * 改动任何表结构时，必须把下面对应常量 +1；旧文件版本不一致时直接报错，
 * 由开发者删除重建（存档重新开档、WorldPack 重新 import、Canon 重新 build），
 * 绝不在运行时代码里保留“旧版结构 / 旧字段”的兜底分支。
 */
export const SAVE_SCHEMA_VERSION = 10;
export const WORLDPACK_SCHEMA_VERSION = 6;
export const CANON_SCHEMA_VERSION = 1;

export class SchemaVersionError extends Error {
  constructor(
    public readonly label: string,
    public readonly filePath: string,
    public readonly found: number,
    public readonly expected: number,
  ) {
    super(
      `${label} 结构版本不匹配：文件为 v${found}，引擎期望 v${expected}（${filePath}）。` +
        '本项目不做向后兼容，请删除该文件并重建（存档重新开档 / WorldPack 重新导入 / Canon 重新构建）。',
    );
    this.name = 'SchemaVersionError';
  }
}

function readUserVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  return Number(row?.user_version ?? 0);
}

function hasUserTables(db: DatabaseSync): boolean {
  const row = db
    .prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .get() as { c: number } | undefined;
  return Number(row?.c ?? 0) > 0;
}

/**
 * 在 initSchema() 之前调用：
 * - 空库（全新文件）→ 返回 stamp()，建表完成后调用即写入当前版本；
 * - 已有表且版本一致 → 放行；
 * - 已有表但版本不一致（含从未打过版本号的旧文件）→ 抛 SchemaVersionError。
 */
export function guardSchemaVersion(
  db: DatabaseSync,
  opts: { label: string; filePath: string; expected: number },
): () => void {
  const found = readUserVersion(db);
  if (!hasUserTables(db)) {
    return () => {
      db.exec(`PRAGMA user_version = ${opts.expected}`);
    };
  }
  if (found !== opts.expected) {
    throw new SchemaVersionError(opts.label, opts.filePath, found, opts.expected);
  }
  return () => undefined;
}

/**
 * 原子建表与版本打标：将全新库的 initSchema() DDL 与 PRAGMA user_version 置于同一 BEGIN IMMEDIATE 事务内，
 * 防止建表与打版本之间异常中断留下“残表 + user_version = 0”。
 */
export function runSchemaInitWithVersionGuard(
  db: DatabaseSync,
  opts: { label: string; filePath: string; expected: number },
  initFn: () => void,
): void {
  const found = readUserVersion(db);
  const existingTables = hasUserTables(db);
  if (existingTables && found !== opts.expected) {
    throw new SchemaVersionError(opts.label, opts.filePath, found, opts.expected);
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    initFn();
    if (!existingTables || found === 0) {
      db.exec(`PRAGMA user_version = ${opts.expected}`);
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}
