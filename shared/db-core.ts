import type { Database as SqlDb, SqlJsStatic } from 'sql.js';
import { SCHEMAS, TABLE_NAMES, fieldKinds, settingsSchema, mergeSettings, defaultSettings, YEAR_SCOPED, type TableName, type Settings } from './schema';
import { buildBackup, validateBackup, type BackupFile } from './backup';
import { uid } from './dates';

/**
 * Local SQLite database shared by the Mac app (file storage) and the iPhone web app (IndexedDB storage).
 * sql.js keeps the DB in memory; after every committed change the full image is handed to the storage adapter.
 * sql.js uses SQLite's rollback journal in memory and writes one file — there are no -wal/-shm files to back up.
 */

/** v1.0.0 shipped schema 2. v2.0.0 introduced schema 3. v2.0.1 introduced schema 4. v2.1.0 introduced schema 5. v2.2.0 introduces schema 6. */
export const SCHEMA_VERSION = 6;

export interface ListQuery {
  where?: Record<string, string | number | boolean | null>;
  orderBy?: string;
  desc?: boolean;
  limit?: number;
}

export class DbError extends Error {
  constructor(message: string, public readonly code = 'DB_ERROR') {
    super(message);
  }
}

export interface StorageAdapter {
  /** Called after every committed change with the full database image. Must be atomic. */
  save(bytes: Uint8Array): void | Promise<void>;
}

export interface OpenOptions {
  /** Called before a schema migration with the untouched old image. Must store a verified backup or throw. */
  beforeMigrate?: (bytes: Uint8Array, from: number, to: number) => void | Promise<void>;
  now?: () => Date;
}

const SQL_TYPE = { json: 'TEXT', text: 'TEXT', num: 'REAL', bool: 'INTEGER' } as const;
const NOT_SYNCED = new Set<string>(['notifications']);

export interface ChangeRecord {
  seq: number;
  tbl: string;
  row_id: string;
  op: 'upsert' | 'delete';
}

export class AppDatabase {
  protected db!: SqlDb;
  private kinds = new Map<TableName, Record<string, 'json' | 'bool' | 'num' | 'text'>>();
  private inTx = 0;
  private applyingRemote = false;
  onChange: (tables: string[]) => void = () => {};
  recovered: { from: string; corruptFile: string } | null = null;
  migratedFrom: number | null = null;

  constructor(protected storage: StorageAdapter) {
    for (const t of TABLE_NAMES) this.kinds.set(t, fieldKinds(t));
  }

  static integrityOk(SQL: SqlJsStatic, bytes: Uint8Array): boolean {
    try {
      const d = new SQL.Database(bytes);
      const ok = d.exec('PRAGMA integrity_check')[0]?.values[0]?.[0] === 'ok';
      d.close();
      return ok;
    } catch {
      return false;
    }
  }

  /** Open from an existing image (or null for a brand-new database) and run migrations. */
  static async fromBytes<T extends AppDatabase>(this: new (s: StorageAdapter) => T, SQL: SqlJsStatic, bytes: Uint8Array | null, storage: StorageAdapter, opts: OpenOptions = {}): Promise<T> {
    const inst = new this(storage);
    if (bytes) {
      inst.db = new SQL.Database(bytes);
      if (inst.db.exec('PRAGMA integrity_check')[0]?.values[0]?.[0] !== 'ok') throw new DbError('Integrity check failed', 'CORRUPT');
    } else inst.db = new SQL.Database();
    inst.db.exec('PRAGMA foreign_keys = OFF;');
    const from = inst.currentVersion();
    if (from > SCHEMA_VERSION) throw new DbError(`This data was created by a newer version of MYP Student Hub (database schema ${from}; this app supports ${SCHEMA_VERSION}). Install the newer version.`, 'NEWER_SCHEMA');
    if (bytes && from < SCHEMA_VERSION && opts.beforeMigrate) await opts.beforeMigrate(bytes, from, SCHEMA_VERSION);
    try {
      inst.migrate(from, opts.now?.() ?? new Date());
    } catch (e) {
      // Nothing has been saved yet: the original image on disk is untouched.
      inst.db.close();
      throw e instanceof DbError ? e : new DbError('Migration failed: ' + String((e as Error)?.message ?? e), 'MIGRATION_FAILED');
    }
    if (inst.db.exec('PRAGMA integrity_check')[0]?.values[0]?.[0] !== 'ok') throw new DbError('Integrity check failed after migration', 'MIGRATION_FAILED');
    inst.migratedFrom = bytes && from < SCHEMA_VERSION ? from : null;
    await inst.storage.save(inst.db.export());
    return inst;
  }

  /* ---------------- schema / migrations ---------------- */
  private currentVersion(): number {
    const has = this.db.exec(`SELECT name FROM sqlite_master WHERE type='table' AND name='meta'`)[0];
    if (!has) return 0;
    return Number(this.scalar(`SELECT value FROM meta WHERE key='schema_version'`) ?? 0);
  }

  private migrate(current: number, now: Date) {
    this.db.exec('BEGIN');
    try {
      this.db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS reminder_log (key TEXT PRIMARY KEY, status TEXT NOT NULL, at INTEGER NOT NULL, snooze_until INTEGER);`);
      // Create tables / add new columns (additive only — existing columns and rows are never dropped).
      for (const t of TABLE_NAMES) {
        const kinds = this.kinds.get(t)!;
        const cols = Object.entries(kinds).map(([c, k]) => (c === 'id' ? 'id TEXT PRIMARY KEY' : `"${c}" ${SQL_TYPE[k]}`));
        this.db.exec(`CREATE TABLE IF NOT EXISTS "${t}" (${cols.join(', ')})`);
        const existing = new Set((this.db.exec(`PRAGMA table_info("${t}")`)[0]?.values ?? []).map((r) => String(r[1])));
        for (const [c, k] of Object.entries(kinds)) if (!existing.has(c)) this.db.exec(`ALTER TABLE "${t}" ADD COLUMN "${c}" ${SQL_TYPE[k]}`);
      }
      const steps: Record<number, () => void> = {
        1: () => {
          this.db.exec(`CREATE INDEX IF NOT EXISTS idx_asg_due ON assignments(due_date);
            CREATE INDEX IF NOT EXISTS idx_ses_start ON study_sessions(start);
            CREATE INDEX IF NOT EXISTS idx_evt_start ON events(start);
            CREATE INDEX IF NOT EXISTS idx_card_deck ON flashcards(deck_id, due);
            CREATE INDEX IF NOT EXISTS idx_notif_created ON notifications(created_at);`);
        },
        2: () => {
          this.db.exec(`UPDATE subjects SET active_criteria='["A","B","C","D"]' WHERE active_criteria IS NULL`);
        },
        3: () => this.migrateToV3(now),
        4: () => this.migrateToV4(),
        5: () => this.migrateToV5(),
        6: () => this.migrateToV6(now),
      };
      for (let v = current + 1; v <= SCHEMA_VERSION; v++) {
        steps[v]?.();
        this.db.run(`INSERT OR REPLACE INTO meta(key,value) VALUES('schema_version', ?)`, [String(v)]);
      }
      this.db.exec(`CREATE TABLE IF NOT EXISTS sync_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, row_id TEXT NOT NULL, op TEXT NOT NULL, at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sync_revs (tbl TEXT NOT NULL, row_id TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY (tbl, row_id));
        CREATE TABLE IF NOT EXISTS sync_conflicts (id TEXT PRIMARY KEY, tbl TEXT NOT NULL, row_id TEXT NOT NULL, local TEXT, remote TEXT, at INTEGER NOT NULL, resolved INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX IF NOT EXISTS idx_asg_year ON assignments(academic_year_id);
        CREATE INDEX IF NOT EXISTS idx_asm_year ON assessments(academic_year_id);`);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /**
   * v1 → v2 data migration. Every v1 record belonged to the single academic year v1 tracked, so it is linked to a
   * new academic year created from the profile (flagged needs_review: dates are an editable guess).
   * Classification is NOT guessed: v1 never asked, so records become "unclassified" for the student to review.
   * Academic periods are left unassigned (suggested later from dates, confirmed by the student).
   */
  private migrateToV3(now: Date) {
    const settingsRaw = this.scalar(`SELECT value FROM settings WHERE key='app'`);
    const settings = settingsRaw ? safeJson(settingsRaw) : null;
    const anyData = YEAR_SCOPED.some((t) => Number(this.scalar(`SELECT COUNT(*) FROM "${t}"`) ?? 0) > 0);
    if (!anyData && !settings?.onboarded) return;
    const name: string = settings?.profile?.academic_year || `${now.getFullYear()}–${now.getFullYear() + 1}`;
    const m = name.match(/(\d{4})\D+(\d{2,4})/);
    const y1 = m ? +m[1] : now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
    const y2 = m ? (m[2].length === 2 ? 2000 + +m[2] : +m[2]) : y1 + 1;
    const yearId = 'year-' + uid();
    const ts = now.toISOString();
    const grade = settings?.profile?.grade_level || 'Grade 10';
    const py = Number(String(settings?.profile?.programme_year ?? '').match(/\d/)?.[0] ?? 5);
    this.insertRow('academic_years', SCHEMAS.academic_years.parse({
      id: yearId, created_at: ts, updated_at: ts, name, start_date: `${y1}-08-01`, end_date: `${y2}-06-30`,
      grade_level: grade, programme: 'myp', programme_year: py, school: settings?.profile?.school ?? '', status: 'active', needs_review: true,
    }) as any);
    for (const t of YEAR_SCOPED) if (t !== 'academic_periods' && t !== 'timetables' && t !== 'reports' && t !== 'core_items') this.db.run(`UPDATE "${t}" SET academic_year_id = ? WHERE academic_year_id IS NULL`, [yearId]);
    this.db.exec(`UPDATE subjects SET lineage_id = id WHERE lineage_id IS NULL;
      UPDATE subjects SET programme = 'myp' WHERE programme IS NULL;
      UPDATE assignments SET classification = 'unclassified' WHERE classification IS NULL;
      UPDATE assessments SET classification = 'unclassified' WHERE classification IS NULL;
      UPDATE assignments SET format = CASE type WHEN 'homework' THEN 'homework' WHEN 'project' THEN 'project' WHEN 'test' THEN 'test' WHEN 'presentation' THEN 'presentation' WHEN 'lab' THEN 'lab_report' WHEN 'essay' THEN 'essay' WHEN 'other' THEN 'other' ELSE NULL END WHERE format IS NULL;`);
    if (settings) {
      settings.active_year_id = yearId;
      this.db.run(`INSERT OR REPLACE INTO settings(key,value) VALUES('app', ?)`, [JSON.stringify(settings)]);
    }
  }

  /**
   * 2.0.0 → 2.0.1. Additive: new columns (filled with defaults on read) and the new reminders table.
   * The only derived value is the display category of existing assignments; academic classification, format,
   * grades and dates are untouched. Existing timetables stay "every week" until the student assigns them to A or B,
   * and every year keeps a single-week rotation until the student turns on A/B. Nothing is converted silently:
   * 2.0.0 "reminder" events stay events (Change type can convert them).
   */
  private migrateToV4() {
    this.db.exec(`UPDATE assignments SET item_type = CASE WHEN format = 'test' OR type IN ('test', 'assessment') THEN 'assessment' ELSE 'assignment' END WHERE item_type IS NULL;
      UPDATE events SET status = 'scheduled' WHERE status IS NULL;
      CREATE INDEX IF NOT EXISTS idx_asg_type ON assignments(item_type);
      CREATE INDEX IF NOT EXISTS idx_rem_at ON reminders(at);`);
  }

  /**
   * 2.0.1 → 2.1.0. Purely additive: new columns (catch-up fields, exam links, exam-window display) read with their
   * defaults and the new time_blocks table. No existing value is rewritten — grades, classifications, timetables
   * and their Week A/B tags are untouched. The version bump exists so a verified pre-upgrade backup is always taken.
   */
  private migrateToV5() {
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_asg_original ON assignments(original_id);`);
  }

  /**
   * 2.1.0 → 2.2.0. Additive: semester tracking, exam seasons, exam reports and the achievements table.
   * The only new rows: an active year with no semester gets "Semester 1" covering the whole year (so the academic
   * period selector is never empty), and the first semester of each active year is marked as the current one.
   * No record is reassigned, no grade or report is changed, and no year is moved to Semester 2 by date.
   */
  private migrateToV6(now: Date) {
    const years = this.db.exec(`SELECT id, start_date, end_date FROM academic_years WHERE status = 'active'`)[0]?.values ?? [];
    for (const [id, start, end] of years as [string, string, string][]) {
      const first = this.db.exec(`SELECT id FROM academic_periods WHERE academic_year_id = ? AND kind = 'semester' ORDER BY start_date, sort_order LIMIT 1`, [id])[0]?.values?.[0]?.[0] as string | undefined;
      let semId = first;
      if (!semId) {
        const ts = now.toISOString();
        // Deterministic id: every device migrating the same synced year creates the same record (no duplicates).
        semId = `per-s1-${id}`;
        this.insertRow('academic_periods', SCHEMAS.academic_periods.parse({ id: semId, created_at: ts, updated_at: ts, academic_year_id: id, name: 'Semester 1', kind: 'semester', start_date: start, end_date: end, status: 'active' }) as any);
      } else this.db.run(`UPDATE academic_periods SET status = 'active' WHERE id = ? AND status IS NULL`, [semId]);
      this.db.run(`UPDATE academic_years SET active_semester_id = ? WHERE id = ? AND active_semester_id IS NULL`, [semId, id]);
    }
  }

  get schemaVersion() {
    return Number(this.scalar(`SELECT value FROM meta WHERE key='schema_version'`) ?? 0);
  }

  protected scalar(sql: string, params: any[] = []): any {
    const st = this.db.prepare(sql);
    try {
      st.bind(params);
      return st.step() ? st.get()[0] : undefined;
    } finally {
      st.free();
    }
  }
  protected all(sql: string, params: any[] = []): Record<string, any>[] {
    const st = this.db.prepare(sql);
    const out: Record<string, any>[] = [];
    try {
      st.bind(params);
      while (st.step()) out.push(st.getAsObject());
    } finally {
      st.free();
    }
    return out;
  }

  /* ---------------- persistence ---------------- */
  private pendingSave: Promise<void> | null = null;
  persist() {
    if (this.inTx) return;
    const r = this.storage.save(this.db.export());
    if (r && typeof (r as any).then === 'function') this.pendingSave = (r as Promise<void>).catch((e) => console.error('[db] save failed', e));
  }
  async flush() {
    await this.pendingSave;
  }

  transaction<T>(fn: () => T, tables: string[] = []): T {
    this.inTx++;
    if (this.inTx === 1) this.db.exec('BEGIN');
    try {
      const r = fn();
      this.inTx--;
      if (this.inTx === 0) {
        this.db.exec('COMMIT');
        this.persist();
        if (tables.length) this.onChange(tables);
      }
      return r;
    } catch (e) {
      this.inTx--;
      if (this.inTx === 0) this.db.exec('ROLLBACK');
      throw e;
    }
  }

  close() {
    this.persist();
    this.db.close();
  }
  exportBytes(): Uint8Array {
    return this.db.export();
  }

  /* ---------------- encode / decode ---------------- */
  private assertTable(t: string): asserts t is TableName {
    if (!TABLE_NAMES.includes(t as TableName)) throw new DbError(`Unknown table ${t}`, 'BAD_TABLE');
  }
  private encode(t: TableName, row: Record<string, any>) {
    const kinds = this.kinds.get(t)!;
    const cols = Object.keys(kinds);
    const vals = cols.map((c) => {
      const v = row[c];
      if (v === undefined || v === null) return null;
      switch (kinds[c]) {
        case 'json':
          return JSON.stringify(v);
        case 'bool':
          return v ? 1 : 0;
        default:
          return v;
      }
    });
    return { cols, vals };
  }
  private decode(t: TableName, raw: Record<string, any>) {
    const kinds = this.kinds.get(t)!;
    const out: Record<string, any> = {};
    for (const [c, k] of Object.entries(kinds)) {
      const v = raw[c];
      if (v === null || v === undefined) out[c] = null;
      else if (k === 'json') out[c] = safeJson(v);
      else if (k === 'bool') out[c] = !!v;
      else if (k === 'num') out[c] = Number(v);
      else out[c] = String(v);
    }
    const cleaned = Object.fromEntries(Object.entries(out).filter(([, v]) => v !== null));
    const parsed = SCHEMAS[t].safeParse(cleaned);
    return parsed.success ? parsed.data : out;
  }

  /* ---------------- archived-year protection ---------------- */
  private lockedYears(): Set<string> {
    return new Set(this.all(`SELECT id FROM academic_years WHERE status = 'archived' AND (unlocked IS NULL OR unlocked = 0)`).map((r) => String(r.id)));
  }
  private assertWritable(t: TableName, rows: Record<string, any>[]) {
    if (this.applyingRemote || !(YEAR_SCOPED as string[]).includes(t)) return;
    const locked = this.lockedYears();
    if (!locked.size) return;
    for (const r of rows) if (r && r.academic_year_id && locked.has(r.academic_year_id)) throw new DbError('This academic year is archived and read-only. Unlock it in Academic Years to make corrections.', 'READ_ONLY');
  }

  /* ---------------- sync change log ---------------- */
  private logChange(t: string, id: string, op: 'upsert' | 'delete') {
    if (this.applyingRemote || NOT_SYNCED.has(t)) return;
    this.db.run(`INSERT INTO sync_outbox(tbl,row_id,op,at) VALUES(?,?,?,?)`, [t, id, op, Date.now()]);
  }
  outbox(limit = 500): ChangeRecord[] {
    return this.all(`SELECT seq, tbl, row_id, op FROM sync_outbox ORDER BY seq LIMIT ?`, [limit]) as ChangeRecord[];
  }
  outboxCount(): number {
    return Number(this.scalar(`SELECT COUNT(*) FROM sync_outbox`) ?? 0);
  }
  ackOutbox(maxSeq: number) {
    this.db.run(`DELETE FROM sync_outbox WHERE seq <= ?`, [maxSeq]);
    this.persist();
  }
  /** Queue every existing record for upload (first-time account linking). Idempotent: rows already queued are not duplicated. */
  queueAllForUpload(): number {
    let n = 0;
    this.transaction(() => {
      for (const t of TABLE_NAMES) {
        if (NOT_SYNCED.has(t)) continue;
        for (const r of this.all(`SELECT id FROM "${t}" WHERE id NOT IN (SELECT row_id FROM sync_outbox WHERE tbl = ?)`, [t])) {
          this.db.run(`INSERT INTO sync_outbox(tbl,row_id,op,at) VALUES(?,?,?,?)`, [t, r.id, 'upsert', Date.now()]);
          n++;
        }
      }
      this.db.run(`INSERT OR IGNORE INTO sync_outbox(tbl,row_id,op,at) VALUES('settings','app','upsert',?)`, [Date.now()]);
    });
    return n;
  }
  getRev(tbl: string, id: string): number {
    return Number(this.scalar(`SELECT rev FROM sync_revs WHERE tbl = ? AND row_id = ?`, [tbl, id]) ?? 0);
  }
  setRev(tbl: string, id: string, rev: number) {
    this.db.run(`INSERT OR REPLACE INTO sync_revs(tbl,row_id,rev) VALUES(?,?,?)`, [tbl, id, rev]);
  }
  hasPending(tbl: string, id: string): boolean {
    return !!this.scalar(`SELECT 1 FROM sync_outbox WHERE tbl = ? AND row_id = ? LIMIT 1`, [tbl, id]);
  }
  requeue(tbl: string, id: string) {
    this.db.run(`INSERT INTO sync_outbox(tbl,row_id,op,at) VALUES(?,?,?,?)`, [tbl, id, 'upsert', Date.now()]);
    this.persist();
  }
  /** Remove everything local (used only when switching this device to a different account, after a verified backup). */
  /**
   * Replace this device's data with another account's (the caller has written a verified backup first).
   * The previous student's records and personal settings (profile, study prefs…) are removed; this device's own
   * preferences (theme, sync options, AI provider…) and its device id are kept. Nothing is queued for upload, so the
   * new account's settings come down from the cloud instead of being overwritten by defaults.
   */
  resetForAccountSwitch(user: { id: string; email: string }, personalKeys: readonly string[]) {
    const prev = this.getSettings() as Record<string, any>;
    const deviceOnly = Object.fromEntries(Object.entries(prev).filter(([k]) => !personalKeys.includes(k)));
    const deviceId = this.getMeta('device_id');
    this.wipe();
    this.db.exec(`DELETE FROM sync_revs; DELETE FROM sync_conflicts;`);
    this.setSettings({ ...deviceOnly, sync: { ...prev.sync, enabled: true, linked_user_id: user.id, linked_email: user.email } }, { remote: true });
    if (deviceId) this.setMeta('device_id', deviceId);
    this.setMeta('linked_user_id', user.id);
    this.persist();
  }
  getMeta(key: string): string | null {
    return (this.scalar(`SELECT value FROM sync_meta WHERE key = ?`, [key]) as string) ?? null;
  }
  setMeta(key: string, value: string | null) {
    if (value === null) this.db.run(`DELETE FROM sync_meta WHERE key = ?`, [key]);
    else this.db.run(`INSERT OR REPLACE INTO sync_meta(key,value) VALUES(?,?)`, [key, value]);
    this.persist();
  }
  /** Apply a change that came from the cloud: validated, not re-queued, not blocked by read-only years. */
  applyRemote(t: string, id: string, data: Record<string, any> | null) {
    this.assertTable(t);
    this.applyingRemote = true;
    try {
      this.transaction(() => {
        if (data === null) this.db.run(`DELETE FROM "${t}" WHERE id = ?`, [id]);
        else {
          const res = SCHEMAS[t].safeParse({ ...data, id });
          if (!res.success) throw new DbError(`Remote ${t} record failed validation`, 'VALIDATION');
          this.insertRow(t, res.data as any, true);
        }
      }, [t]);
    } finally {
      this.applyingRemote = false;
    }
  }
  addConflict(tbl: string, rowId: string, local: unknown, remote: unknown) {
    this.db.run(`INSERT INTO sync_conflicts(id,tbl,row_id,local,remote,at) VALUES(?,?,?,?,?,?)`, [uid(), tbl, rowId, JSON.stringify(local), JSON.stringify(remote), Date.now()]);
    this.persist();
    this.onChange(['sync_conflicts']);
  }
  conflicts(): { id: string; tbl: string; row_id: string; local: any; remote: any; at: number }[] {
    return this.all(`SELECT * FROM sync_conflicts WHERE resolved = 0 ORDER BY at`).map((r) => ({ id: String(r.id), tbl: String(r.tbl), row_id: String(r.row_id), at: Number(r.at), local: safeJson(r.local), remote: safeJson(r.remote) }));
  }
  resolveConflict(id: string, keep: 'local' | 'remote') {
    const c = this.all(`SELECT * FROM sync_conflicts WHERE id = ?`, [id])[0];
    if (!c) throw new DbError('Conflict not found', 'NOT_FOUND');
    const chosen = safeJson(keep === 'local' ? c.local : c.remote);
    this.transaction(() => {
      if (c.tbl === 'settings') this.db.run(`INSERT OR REPLACE INTO settings(key,value) VALUES('app', ?)`, [JSON.stringify(mergeSettings(this.getSettings(), chosen))]);
      else if (chosen) this.insertRow(c.tbl as TableName, SCHEMAS[c.tbl as TableName].parse({ ...chosen, updated_at: new Date().toISOString() }) as any, true);
      else this.db.run(`DELETE FROM "${c.tbl}" WHERE id = ?`, [c.row_id]);
      // The chosen version becomes the newest change and is uploaded.
      this.db.run(`INSERT INTO sync_outbox(tbl,row_id,op,at) VALUES(?,?,?,?)`, [c.tbl, c.row_id, chosen ? 'upsert' : 'delete', Date.now()]);
      this.db.run(`UPDATE sync_conflicts SET resolved = 1 WHERE id = ?`, [id]);
    }, [c.tbl, 'sync_conflicts']);
  }

  /* ---------------- CRUD ---------------- */
  list(t: string, q: ListQuery = {}) {
    this.assertTable(t);
    const kinds = this.kinds.get(t)!;
    const params: any[] = [];
    const clauses: string[] = [];
    for (const [k, v] of Object.entries(q.where ?? {})) {
      if (!(k in kinds)) throw new DbError(`Unknown column ${k}`, 'BAD_COLUMN');
      if (v === null) clauses.push(`"${k}" IS NULL`);
      else {
        clauses.push(`"${k}" = ?`);
        params.push(typeof v === 'boolean' ? (v ? 1 : 0) : v);
      }
    }
    let sql = `SELECT * FROM "${t}"`;
    if (clauses.length) sql += ' WHERE ' + clauses.join(' AND ');
    const order = q.orderBy ?? 'created_at';
    if (!(order in kinds)) throw new DbError(`Unknown column ${order}`, 'BAD_COLUMN');
    sql += ` ORDER BY "${order}" ${q.desc ? 'DESC' : 'ASC'}`;
    if (q.limit) sql += ` LIMIT ${Math.max(1, Math.min(100000, Math.floor(q.limit)))}`;
    return this.all(sql, params).map((r) => this.decode(t, r));
  }

  get(t: string, id: string) {
    this.assertTable(t);
    const r = this.all(`SELECT * FROM "${t}" WHERE id = ?`, [id])[0];
    return r ? this.decode(t, r) : null;
  }

  count(t: string): number {
    this.assertTable(t);
    return Number(this.scalar(`SELECT COUNT(*) FROM "${t}"`) ?? 0);
  }

  private insertRow(t: TableName, row: Record<string, any>, replace = false) {
    const { cols, vals } = this.encode(t, row);
    this.db.run(`INSERT ${replace ? 'OR REPLACE ' : ''}INTO "${t}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`, vals as any[]);
  }

  /** Records created while a year is active are attached to it automatically. */
  private withYear(t: TableName, input: Record<string, any>) {
    if (!(YEAR_SCOPED as string[]).includes(t) || 'academic_year_id' in input) return input;
    const y = this.getSettings().active_year_id;
    return y ? { ...input, academic_year_id: y } : input;
  }

  create(t: string, input: Record<string, any>) {
    this.assertTable(t);
    const now = new Date().toISOString();
    const res = SCHEMAS[t].safeParse({ ...this.withYear(t, input), id: input.id ?? uid(), created_at: now, updated_at: now });
    if (!res.success) throw new DbError(formatZod(res.error), 'VALIDATION');
    const row = res.data as Record<string, any>;
    if (this.get(t, row.id)) throw new DbError('A record with this id already exists', 'DUPLICATE');
    this.assertWritable(t, [row]);
    this.transaction(() => {
      this.insertRow(t, row);
      this.logChange(t, row.id, 'upsert');
    }, [t]);
    return row;
  }

  createMany(t: string, inputs: Record<string, any>[]) {
    this.assertTable(t);
    const now = new Date().toISOString();
    const rows = inputs.map((input) => {
      const res = SCHEMAS[t as TableName].safeParse({ ...this.withYear(t as TableName, input), id: input.id ?? uid(), created_at: now, updated_at: now });
      if (!res.success) throw new DbError(formatZod(res.error), 'VALIDATION');
      return res.data as Record<string, any>;
    });
    this.assertWritable(t, rows);
    this.transaction(() => rows.forEach((r) => (this.insertRow(t as TableName, r), this.logChange(t, r.id, 'upsert'))), [t]);
    return rows;
  }

  update(t: string, id: string, patch: Record<string, any>) {
    this.assertTable(t);
    const existing = this.get(t, id) as any;
    if (!existing) throw new DbError('Record not found', 'NOT_FOUND');
    const res = SCHEMAS[t].safeParse({ ...existing, ...patch, id, created_at: existing.created_at, updated_at: new Date().toISOString() });
    if (!res.success) throw new DbError(formatZod(res.error), 'VALIDATION');
    if (t !== 'academic_years') this.assertWritable(t, [existing, res.data as any]);
    this.transaction(() => {
      this.insertRow(t, res.data as any, true);
      this.logChange(t, id, 'upsert');
    }, [t]);
    return res.data;
  }

  /** Update many rows in one transaction (bulk review of migrated records). */
  updateMany(t: string, ids: string[], patch: Record<string, any>) {
    this.assertTable(t);
    let n = 0;
    this.transaction(() => {
      for (const id of ids) {
        this.update(t, id, patch);
        n++;
      }
    }, [t]);
    return n;
  }

  /** Delete a record and tidy up references. Every affected row is logged for sync. */
  remove(t: string, id: string) {
    this.assertTable(t);
    if (t === 'academic_years') {
      throw new DbError(
        'Academic years require the dedicated year deletion process.',
        'VALIDATION'
      );
    }
    const existing = this.get(t, id) as any;
    if (existing) this.assertWritable(t, [existing]);
    const touched = new Set<string>([t]);
    this.transaction(() => {
      const nullify = (table: TableName, col: string) => {
        const ids = this.all(`SELECT id FROM "${table}" WHERE "${col}" = ?`, [id]).map((r) => String(r.id));
        if (!ids.length) return;
        this.db.run(`UPDATE "${table}" SET "${col}" = NULL WHERE "${col}" = ?`, [id]);
        ids.forEach((x) => this.logChange(table, x, 'upsert'));
        touched.add(table);
      };
      const cascade = (table: TableName, col: string) => {
        const ids = this.all(`SELECT id FROM "${table}" WHERE "${col}" = ?`, [id]).map((r) => String(r.id));
        if (!ids.length) return;
        this.db.run(`DELETE FROM "${table}" WHERE "${col}" = ?`, [id]);
        ids.forEach((x) => this.logChange(table, x, 'delete'));
        touched.add(table);
      };
      this.db.run(`DELETE FROM "${t}" WHERE id = ?`, [id]);
      this.logChange(t, id, 'delete');
      if (t === 'subjects') {
        cascade('assessments', 'subject_id');
        for (const tb of ['assignments', 'events', 'study_sessions', 'focus_logs', 'notes', 'resources', 'decks', 'quizzes', 'exams', 'goals', 'core_items'] as TableName[]) nullify(tb, 'subject_id');
      }
      if (t === 'assignments') for (const tb of ['assessments', 'study_sessions', 'focus_logs', 'notes', 'resources'] as TableName[]) nullify(tb, 'assignment_id');
      if (t === 'exams') nullify('study_sessions', 'exam_id');
      if (t === 'decks') cascade('flashcards', 'deck_id');
      if (t === 'quizzes') cascade('quiz_attempts', 'quiz_id');
      if (t === 'academic_periods') {
        nullify('assignments', 'period_id');
        nullify('assessments', 'period_id');
        nullify('reports', 'period_id');
      }
    });
    this.onChange([...touched]);
    return [...touched];
  }

  impact(t: string, id: string): Record<string, number> {
    this.assertTable(t);
    const c = (sql: string) => Number(this.scalar(sql, [id]) ?? 0);
    if (t === 'subjects')
      return {
        assessments: c(`SELECT COUNT(*) FROM assessments WHERE subject_id=?`),
        assignments: c(`SELECT COUNT(*) FROM assignments WHERE subject_id=?`),
        notes: c(`SELECT COUNT(*) FROM notes WHERE subject_id=?`),
        reports: c(`SELECT COUNT(*) FROM reports WHERE entries LIKE '%' || ? || '%'`),
      };
    if (t === 'decks') return { flashcards: c(`SELECT COUNT(*) FROM flashcards WHERE deck_id=?`) };
    if (t === 'quizzes') return { attempts: c(`SELECT COUNT(*) FROM quiz_attempts WHERE quiz_id=?`) };
    if (t === 'assignments') return { sessions: c(`SELECT COUNT(*) FROM study_sessions WHERE assignment_id=?`) };
    if (t === 'academic_years') {
      const out: Record<string, number> = {};
      for (const tb of YEAR_SCOPED) out[tb] = c(`SELECT COUNT(*) FROM "${tb}" WHERE academic_year_id=?`);
      return out;
    }
    return {};
  }

  /* ---------------- settings ---------------- */
  getSettings(): Settings {
    const raw = this.scalar(`SELECT value FROM settings WHERE key='app'`);
    if (!raw) return defaultSettings();
    try {
      return mergeSettings(defaultSettings(), JSON.parse(raw));
    } catch {
      return defaultSettings();
    }
  }
  setSettings(patch: unknown, opts: { remote?: boolean } = {}): Settings {
    const next = mergeSettings(this.getSettings(), patch);
    this.transaction(() => {
      this.db.run(`INSERT OR REPLACE INTO settings(key,value) VALUES('app', ?)`, [JSON.stringify(next)]);
      if (!opts.remote) this.db.run(`INSERT INTO sync_outbox(tbl,row_id,op,at) VALUES('settings','app','upsert',?)`, [Date.now()]);
    }, ['settings']);
    return next;
  }

  /* ---------------- reminder log ---------------- */
  reminderLog(sinceMs: number) {
    const rows = this.all(`SELECT key, status, at, snooze_until FROM reminder_log WHERE at >= ? OR status = 'snoozed'`, [sinceMs]);
    return new Map(rows.map((r) => [String(r.key), { status: r.status as any, snooze_until: r.snooze_until === null ? null : Number(r.snooze_until) }]));
  }
  logReminders(entries: { key: string; status: string; snooze_until?: number | null }[]) {
    if (!entries.length) return;
    const now = Date.now();
    this.transaction(() => {
      for (const e of entries) this.db.run(`INSERT OR REPLACE INTO reminder_log(key,status,at,snooze_until) VALUES(?,?,?,?)`, [e.key, e.status, now, e.snooze_until ?? null]);
    });
  }
  pruneReminderLog(olderThanMs: number) {
    this.transaction(() => this.db.run(`DELETE FROM reminder_log WHERE at < ? AND status != 'snoozed'`, [olderThanMs]));
  }

  /* ---------------- backup (JSON) ---------------- */
  exportAll(): BackupFile {
    const data: Record<string, unknown[]> = {};
    for (const t of TABLE_NAMES) data[t] = this.list(t);
    const s = this.getSettings() as any;
    // Portable backups never contain sync credentials or account identifiers.
    const safe = { ...s, sync: { ...s.sync, anon_key: '', linked_user_id: null, linked_email: null, enabled: false } };
    return buildBackup(data, safe, this.schemaVersion);
  }

  restoreReplace(backup: unknown) {
    const v = validateBackup(backup);
    if (!v.ok) throw new DbError('Backup is invalid: ' + v.errors.join('; '), 'BAD_BACKUP');
    const b = backup as BackupFile;
    const keepSync = this.getSettings().sync;
    this.transaction(() => {
      for (const t of TABLE_NAMES) {
        this.db.run(`DELETE FROM "${t}"`);
        for (const r of (b.data[t] ?? []) as any[]) this.insertRow(t, SCHEMAS[t].parse(r) as any);
      }
      this.db.run(`DELETE FROM reminder_log`);
      const s = settingsSchema.safeParse(b.settings);
      if (s.success) this.db.run(`INSERT OR REPLACE INTO settings(key,value) VALUES('app', ?)`, [JSON.stringify({ ...s.data, sync: keepSync })]);
    }, [...TABLE_NAMES, 'settings']);
    return v.counts;
  }

  restoreMerge(backup: unknown) {
    const v = validateBackup(backup);
    if (!v.ok) throw new DbError('Backup is invalid: ' + v.errors.join('; '), 'BAD_BACKUP');
    const b = backup as BackupFile;
    const report = { added: 0, updated: 0, keptLocal: 0 };
    this.transaction(() => {
      for (const t of TABLE_NAMES) {
        for (const r of (b.data[t] ?? []) as any[]) {
          const row = SCHEMAS[t].parse(r) as any;
          const existing = this.get(t, row.id) as any;
          if (!existing) {
            this.insertRow(t, row);
            this.logChange(t, row.id, 'upsert');
            report.added++;
          } else if (String(row.updated_at) > String(existing.updated_at)) {
            this.insertRow(t, row, true);
            this.logChange(t, row.id, 'upsert');
            report.updated++;
          } else report.keptLocal++;
        }
      }
    }, [...TABLE_NAMES]);
    return report;
  }

  wipe() {
    this.transaction(() => {
      for (const t of TABLE_NAMES) this.db.run(`DELETE FROM "${t}"`);
      this.db.run(`DELETE FROM reminder_log`);
      this.db.run(`DELETE FROM settings`);
      this.db.run(`DELETE FROM sync_outbox`);
      this.db.run(`DELETE FROM sync_meta`);
    }, [...TABLE_NAMES, 'settings']);
  }

  /** Counts per table, used to verify migrations, uploads and restores. */
  counts(): Record<string, number> {
    return Object.fromEntries(TABLE_NAMES.map((t) => [t, this.count(t)]));
  }

  /** Row counts for every table in the file (including settings and logs) plus SQLite's integrity check. */
  fileReport(): { integrity: string; counts: Record<string, number> } {
    const names = (this.db.exec(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)[0]?.values ?? []).map((r) => String(r[0]));
    const counts = Object.fromEntries(names.map((t) => [t, Number(this.scalar(`SELECT COUNT(*) FROM "${t.replace(/"/g, '""')}"`) ?? 0)]));
    return { integrity: String(this.scalar('PRAGMA integrity_check') ?? ''), counts };
  }
}

function safeJson(v: string) {
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}
function formatZod(err: any): string {
  return (err.issues ?? []).slice(0, 3).map((i: any) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; ') || 'Invalid data';
}
