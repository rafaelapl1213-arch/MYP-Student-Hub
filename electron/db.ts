import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { AppDatabase as CoreDatabase, DbError, SCHEMA_VERSION, type StorageAdapter, type ListQuery } from '../shared/db-core';

export { DbError, SCHEMA_VERSION, type ListQuery };

let SQL: SqlJsStatic | null = null;
export async function loadSql(wasmPath?: string) {
  if (SQL) return SQL;
  const candidates = [wasmPath, path.join(__dirname, 'sql-wasm.wasm'), path.join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm')].filter(Boolean) as string[];
  const file = candidates.find((p) => fs.existsSync(p));
  if (!file) throw new DbError('SQLite engine (sql-wasm.wasm) not found', 'NO_WASM');
  const bin = fs.readFileSync(file);
  SQL = await initSqlJs({ wasmBinary: bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer });
  return SQL;
}

/** Atomic write: temp file → fsync → rename over the original. */
export function atomicWrite(file: string, data: Uint8Array | string, mode = 0o600) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  const fd = fs.openSync(tmp, 'w', mode);
  try {
    fs.writeSync(fd, typeof data === 'string' ? Buffer.from(data) : data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

export interface FileOpenOptions {
  /** Directory where the pre-migration backup is written (defaults to <data dir>/Backups). */
  backupDir?: string;
}

/** Desktop database: the shared core + file storage at a fixed path. */
export class AppDatabase extends CoreDatabase {
  file = '';
  preMigrationBackup: string | null = null;

  static async open(file: string, wasmPath?: string, opts: FileOpenOptions = {}): Promise<AppDatabase> {
    const SQLs = await loadSql(wasmPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const storage: StorageAdapter = { save: (bytes) => atomicWrite(file, bytes) };
    const backupDir = opts.backupDir ?? path.join(path.dirname(file), 'Backups');
    let preMigration: string | null = null;
    const beforeMigrate = (bytes: Uint8Array, from: number, to: number) => {
      fs.mkdirSync(backupDir, { recursive: true });
      const target = path.join(backupDir, `pre-migration-schema${from}-to-${to}-${stamp()}.sqlite`);
      atomicWrite(target, bytes);
      // Verify: same bytes on disk and a clean integrity check before we touch anything.
      const back = fs.readFileSync(target);
      if (back.length !== bytes.length || !CoreDatabase.integrityOk(SQLs, back)) throw new DbError('Could not verify the pre-migration backup; the update was stopped and your data was not changed.', 'BACKUP_FAILED');
      preMigration = target;
    };
    let inst: AppDatabase;
    let recovered: AppDatabase['recovered'] = null;
    if (fs.existsSync(file)) {
      const bytes = fs.readFileSync(file);
      if (CoreDatabase.integrityOk(SQLs, bytes)) {
        fs.copyFileSync(file, file + '.prev'); // last known-good copy from this launch
        inst = await AppDatabase.fromBytes(SQLs, bytes, storage, { beforeMigrate });
      } else {
        const corrupt = `${file}.corrupt-${Date.now()}`;
        fs.renameSync(file, corrupt);
        if (fs.existsSync(file + '.prev') && CoreDatabase.integrityOk(SQLs, fs.readFileSync(file + '.prev'))) {
          inst = await AppDatabase.fromBytes(SQLs, fs.readFileSync(file + '.prev'), storage, { beforeMigrate });
          recovered = { from: 'previous launch copy', corruptFile: corrupt };
        } else {
          inst = await AppDatabase.fromBytes(SQLs, null, storage);
          recovered = { from: 'none — started empty', corruptFile: corrupt };
        }
      }
    } else inst = await AppDatabase.fromBytes(SQLs, null, storage);
    inst.file = file;
    inst.recovered = recovered;
    inst.preMigrationBackup = preMigration;
    return inst;
  }
}
