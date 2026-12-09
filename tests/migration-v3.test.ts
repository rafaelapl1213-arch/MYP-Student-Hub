import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { AppDatabase, loadSql } from '../electron/db';
import { SCHEMA_VERSION } from '../shared/db-core';
import { lessonsForDate, weekLetterFor } from '../shared/timetable';
import { countedAssessments } from '../shared/grading';

// Created by the unchanged 2.0.1 code (MYP-Student-Hub-2.0.1-source.tar.gz): the 2.0.0 fixture upgraded by 2.0.1, plus
// 2.0.1 data — Week A/B timetables stored with the legacy week_ab rotation (the shape behind the 2.1.0 date bug),
// an A/B year schedule, reminders, a task, a graded assessment, a meeting and an exam session.
const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'v2.0.1-data');
let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'MYP Student Hub 2.0.1 ñ '));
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

describe('upgrade from 2.0.1 (schema 4) to 2.1.0 (schema 5)', () => {
  it('the fixture really is a populated 2.0.1 database', async () => {
    const r = await rawDump(fs.readFileSync(file));
    expect(r.version).toBe(4);
    const tts = Object.values(r.tables.timetables);
    expect(tts.filter((t: any) => t.week === 'A' || t.week === 'B')).toHaveLength(2);
    expect(Object.keys(r.tables.reminders).length).toBe(2);
  });

  it('keeps every existing row and column value byte-for-byte, with a verified backup', async () => {
    const original = fs.readFileSync(file);
    const before = await rawDump(original);
    const db = await AppDatabase.open(file);
    expect(db.schemaVersion).toBe(SCHEMA_VERSION);
    expect(db.migratedFrom).toBe(4);
    expect(path.basename(db.preMigrationBackup!)).toMatch(new RegExp(`^pre-migration-schema4-to-${SCHEMA_VERSION}-`));
    expect(Buffer.compare(fs.readFileSync(db.preMigrationBackup!), original)).toBe(0);
    db.close();
    const after = await rawDump(fs.readFileSync(file));
    for (const [t, rows] of Object.entries(before.tables)) {
      if (t === 'meta') continue;
      expect(Object.keys(after.tables[t] ?? {}).sort(), `rows of ${t}`).toEqual(Object.keys(rows).sort());
      for (const [id, row] of Object.entries(rows)) for (const [c, v] of Object.entries(row)) expect(after.tables[t][id][c], `${t}.${id}.${c}`).toEqual(v);
    }
    expect(after.tables.time_blocks).toEqual({});
  });

  it('the migrated Week A/B timetable gives Mon 7 – Fri 11 Dec 2026 (Week B) the correct lessons', async () => {
    const db = await AppDatabase.open(file);
    const year = (db.list('academic_years') as any[]).find((y) => y.id === db.getSettings().active_year_id);
    const tts = (db.list('timetables') as any[]).filter((t) => t.academic_year_id === year.id && t.active);
    const B = tts.find((t) => t.week === 'B');
    const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];
    for (const [i, d] of days.entries()) {
      expect(weekLetterFor(year.schedule, d), d).toBe('B');
      const lessons = lessonsForDate(tts, d, [], year.schedule);
      expect(lessons.length, d).toBeGreaterThan(0);
      const expected = B.cells.filter((c: any) => c.col === i).map((c: any) => c.subject_id).sort();
      const taught = lessons.filter((l) => l.kind === 'lesson');
      expect(taught.every((l) => l.timetable_id === B.id && l.col === i), d).toBe(true);
      expect(taught.map((l) => l.subject_id).sort(), d).toEqual(expected);
    }
    expect(lessonsForDate(tts, '2026-12-12', [], year.schedule)).toEqual([]);
    expect(lessonsForDate(tts, '2026-12-13', [], year.schedule)).toEqual([]);
    expect(weekLetterFor(year.schedule, '2026-12-14')).toBe('A');
    db.close();
  });

  it('new fields read with safe defaults; existing grades still count exactly once', async () => {
    const db = await AppDatabase.open(file);
    for (const a of db.list('assignments') as any[]) {
      expect(a.catch_up).toBe(false);
      expect(a.original_id).toBeNull();
      expect(a.catch_up_status).toBeNull();
    }
    for (const e of db.list('events') as any[]) expect(e.exam_display ?? null).toBeNull();
    const asm = db.list('assessments') as any[];
    expect(countedAssessments(asm, db.list('assignments') as any[])).toHaveLength(asm.length);
    db.close();
  });

  it('is idempotent and a failed migration leaves the 2.0.1 file untouched', async () => {
    const original = fs.readFileSync(file);
    const SQL = await loadSql();
    await expect(AppDatabase.fromBytes(SQL, new Uint8Array(original), { save: () => { throw new Error('disk full'); } })).rejects.toThrow(/disk full/);
    expect(Buffer.compare(fs.readFileSync(file), original)).toBe(0);
    (await AppDatabase.open(file)).close();
    const db = await AppDatabase.open(file);
    expect(db.migratedFrom).toBeNull();
    db.close();
  });
});
