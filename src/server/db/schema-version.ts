import type { DatabaseSync } from 'node:sqlite';
export { WORLDPACK_SCHEMA_VERSION } from '../../shared/asset-formats.js';

// These identifiers never change. Each user_version advances independently.
export const SAVE_APPLICATION_ID = 0x44465356; // DFSV
export const WORLDPACK_APPLICATION_ID = 0x44465750; // DFWP
export const CANON_APPLICATION_ID = 0x44464341; // DFCA
export const SAVE_SCHEMA_VERSION = 1;
export const CANON_SCHEMA_VERSION = 1;

interface SchemaIdentity {
  label: string;
  filePath: string;
  applicationId: number;
  expected: number;
}

export class SchemaVersionError extends Error {
  constructor(
    public readonly label: string,
    public readonly filePath: string,
    public readonly found: number,
    public readonly expected: number,
    public readonly foundApplicationId: number,
    public readonly expectedApplicationId: number,
  ) {
    super(
      `${label} 结构版本不匹配：application_id=${foundApplicationId}，user_version=${found}，` +
        `期望 ${expectedApplicationId} / ${expected}（${filePath}）。请核对文件类型和版本，保留原文件并从正式格式重建。`,
    );
    this.name = 'SchemaVersionError';
  }
}

// Check before DDL and before changing journal mode. Only a blank, unmarked DB can be initialized.
export function runSchemaInitWithVersionGuard(
  db: DatabaseSync,
  opts: SchemaIdentity,
  initFn: () => void,
): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
    const { application_id: id } = db.prepare('PRAGMA application_id').get() as { application_id: number };
    const blank = id === 0 && version === 0 && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get();
    if (!blank && (id !== opts.applicationId || version !== opts.expected)) {
      throw new SchemaVersionError(opts.label, opts.filePath, version, opts.expected, id, opts.applicationId);
    }
    initFn();
    if (blank) {
      db.exec(`PRAGMA application_id = ${opts.applicationId}; PRAGMA user_version = ${opts.expected}`);
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* Keep the original error. */ }
    throw err;
  }
}
