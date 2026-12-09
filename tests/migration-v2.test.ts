import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { AppDatabase, loadSql } from '../electron/db';
import { SCHEMA_VERSION } from '../shared/db-core';

// Created by the unchanged 2.0.0 code (commit e678b1d): migrated 1.0 data, OCR-imported timetable, report card,
// a finished MYP year and an active IBDP year with its own timetable, a meeting stored as an assignment, events.
const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'v2.0.0-data');
let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'MYP Student Hub 2.0.0 ñ '));
  file = path.join(dir, 'myp-student-hub.sqlite');
  fs.copyFileSync(path.join(FIXTURE_DIR, 'myp-student-hub.sqlite'), file);
  fs.cpSync(path.join(FIXTURE_DIR, 'Resources'), path.join(dir, 'Resources'), { recursive: true });
});

/** Every table's rows as {id → {column → raw SQLite value}}, read straight from the file (no app code). */
async function rawDump(bytes: Uint8Array) {
  const SQL = await initSqlJs();
  const d = new SQL.Database(bytes);
  const tables = (d.exec(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)[0]?.values ?? []).map((r) => String(r[0]));
  const out: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const t of tables) {
    const r = d.exec(`SELECT * FROM "${t}"`)[0];
    out[t] = {};
    if (!r) continue;
    const key = r.columns.includes('id') ? 'id' : r.columns.includes('key') ? 'key' : r.columns[0];
    for (const row of r.values) {
      const obj = Object.fromEntries(r.columns.map((c, i) => [c, row[i]]));
      out[t][String(obj[key])] = obj;
    }
  }
  const version = Number(d.exec(`SELECT value FROM meta WHERE key='schema_version'`)[0].values[0][0]);
  d.close();
  return { tables: out, version };
}

describe('upgrade from 2.0.0 (schema 3) to 2.0.1 (schema 4)', () => {
  it('the fixture really is a populated 2.0.0 database', async () => {
    const r = await rawDump(fs.readFileSync(file));
    expect(r.version).toBe(3);
    expect(Object.keys(r.tables.timetables)).toHaveLength(2);
    expect(Object.keys(r.tables.academic_years)).toHaveLength(2);
    expect(Object.keys(r.tables.reports)).toHaveLength(1);
    expect(Object.keys(r.tables.assignments).length).toBeGreaterThanOrEqual(10);
  });

  it('keeps every existing row and every existing column value byte-for-byte, with a verified backup', async () => {
    const original = fs.readFileSync(file);
    const before = await rawDump(original);
    const resourcesBefore = Object.fromEntries(fs.readdirSync(path.join(dir, 'Resources')).map((f) => [f, fs.readFileSync(path.join(dir, 'Resources', f)).toString('base64')]));

    const db = await AppDatabase.open(file);
    expect(db.schemaVersion).toBe(SCHEMA_VERSION);
    expect(db.migratedFrom).toBe(3);
    expect(path.basename(db.preMigrationBackup!)).toMatch(new RegExp(`^pre-migration-schema3-to-${SCHEMA_VERSION}-`));
    expect(Buffer.compare(fs.readFileSync(db.preMigrationBackup!), original)).toBe(0);
    db.close();

    const after = await rawDump(fs.readFileSync(file));
    for (const [t, rows] of Object.entries(before.tables)) {
      if (t === 'meta') continue;
      expect(Object.keys(after.tables[t] ?? {}).sort(), `rows of ${t}`).toEqual(Object.keys(rows).sort());
      for (const [id, row] of Object.entries(rows)) for (const [c, v] of Object.entries(row)) expect(after.tables[t][id][c], `${t}.${id}.${c}`).toEqual(v);
    }
    // Attachments untouched.
    for (const [f, b64] of Object.entries(resourcesBefore)) expect(fs.readFileSync(path.join(dir, 'Resources', f)).toString('base64'), f).toBe(b64);
  });

  it('adds the new structure without guessing: timetables stay "every week", years stay single-week, classifications unchanged', async () => {
    const before = await rawDump(fs.readFileSync(file));
    const db = await AppDatabase.open(file);
    for (const t of db.list('timetables') as any[]) {
      expect(t.week).toBeNull();
      expect(t.cells.length).toBeGreaterThan(0);
    }
    for (const y of db.list('academic_years') as any[]) expect(y.schedule).toEqual({ mode: 'single', reference_monday: null, reference_week: 'A', holidays: 'continue', overrides: [] });
    const asg = db.list('assignments') as any[];
    for (const a of asg) expect(a.classification, a.title).toBe(before.tables.assignments[a.id].classification);
    // Display category derived only from the stored format/type; the 2.0.0 "meeting stored as an assignment" is not
    // silently turned into a meeting (the student can use Change type).
    const meeting = asg.find((a) => a.title === 'Meeting with Personal Project supervisor');
    expect(meeting.item_type).toBe('assignment');
    for (const a of asg) expect(a.item_type).toBe(a.format === 'test' || ['test', 'assessment'].includes(a.type) ? 'assessment' : 'assignment');
    // Events keep their kind; status starts as scheduled. 2.0.0 events are not converted to reminders.
    for (const e of db.list('events') as any[]) {
      expect(e.kind).toBe(before.tables.events[e.id].kind);
      expect(e.status).toBe('scheduled');
    }
    expect(db.list('reminders')).toEqual([]);
    // Settings, including the archived year's read-only state and the active year, are unchanged.
    const s = db.getSettings();
    expect(s.profile.name).toBe('Test Student');
    expect(s.active_year_id).toBe((db.list('academic_years') as any[]).find((y) => y.status === 'active').id);
    expect((db.list('academic_years') as any[]).find((y) => y.status === 'archived').unlocked).toBe(false);
  });

  it('is idempotent and a failed migration leaves the 2.0.0 file untouched', async () => {
    const original = fs.readFileSync(file);
    const SQL = await loadSql();
    await expect(AppDatabase.fromBytes(SQL, new Uint8Array(original), { save: () => { throw new Error('disk full'); } })).rejects.toThrow(/disk full/);
    expect(Buffer.compare(fs.readFileSync(file), original)).toBe(0);
    (await AppDatabase.open(file)).close();
    const backups = fs.readdirSync(path.join(dir, 'Backups'));
    const db = await AppDatabase.open(file);
    expect(db.migratedFrom).toBeNull();
    expect(fs.readdirSync(path.join(dir, 'Backups'))).toEqual(backups);
  });
});
