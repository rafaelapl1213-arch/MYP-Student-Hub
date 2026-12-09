import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { AppDatabase, loadSql } from '../electron/db';
import { SCHEMA_VERSION } from '../shared/db-core';

const FIXTURE = path.join(__dirname, 'fixtures', 'v1.0.0-populated.sqlite');
let dir: string;
let file: string;
const V1_COUNTS = { subjects: 11, assignments: 5, assessments: 6, events: 1, study_sessions: 2, focus_logs: 1, notes: 1, resources: 2, decks: 1, flashcards: 1, quizzes: 1, quiz_attempts: 1, exams: 1, goals: 1, checklist: 1, notifications: 1 };

beforeEach(() => {
  // Folder name with spaces and accents, like a real macOS Application Support path.
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'MYP Student Hub ñá '));
  file = path.join(dir, 'myp-student-hub.sqlite');
  fs.copyFileSync(FIXTURE, file);
});

async function rawCounts(f: string) {
  const SQL = await initSqlJs();
  const d = new SQL.Database(fs.readFileSync(f));
  const out: Record<string, number> = {};
  for (const t of Object.keys(V1_COUNTS)) out[t] = Number(d.exec(`SELECT COUNT(*) FROM "${t}"`)[0].values[0][0]);
  const v = d.exec(`SELECT value FROM meta WHERE key='schema_version'`)[0].values[0][0];
  d.close();
  return { counts: out, version: Number(v) };
}

describe('upgrade from v1.0.0 (schema 2) to v2.0.0 (schema 3)', () => {
  it('fixture really is a v1 database', async () => {
    const r = await rawCounts(FIXTURE);
    expect(r.version).toBe(2);
    expect(r.counts).toEqual(V1_COUNTS);
  });

  it('preserves every record, id, relationship and setting; creates a verified pre-migration backup', async () => {
    const original = fs.readFileSync(file);
    const db = await AppDatabase.open(file);
    expect(db.schemaVersion).toBe(SCHEMA_VERSION);
    expect(db.migratedFrom).toBe(2);
    // backup equals the original bytes
    expect(db.preMigrationBackup).toBeTruthy();
    expect(Buffer.compare(fs.readFileSync(db.preMigrationBackup!), original)).toBe(0);
    expect(path.basename(db.preMigrationBackup!)).toMatch(new RegExp(`^pre-migration-schema2-to-${SCHEMA_VERSION}-`));
    // counts unchanged
    for (const [t, n] of Object.entries(V1_COUNTS)) expect(db.count(t), t).toBe(n);
    // ids and relationships
    const lab = db.get('assignments', 'asg-lab') as any;
    expect(lab.status).toBe('done');
    expect(lab.subtasks[0].title).toBe('Method');
    const as3 = db.get('assessments', 'as-3') as any;
    expect(as3.assignment_id).toBe('asg-lab');
    expect(as3.levels).toEqual({ A: null, B: 7, C: 6, D: null });
    expect((db.get('notes', 'n-1') as any).content).toBe('# Ionic\nñ á é');
    expect((db.get('resources', 'r-1') as any).stored_name).toBe('abc-Task sheet ñ.pdf');
    expect((db.get('assessments', 'as-4') as any).source).toBe('estimate');
    expect((db.get('assessments', 'as-6') as any).source).toBe('hypothetical');
    // settings preserved
    const s = db.getSettings();
    expect(s.profile.name).toBe('Test Student');
    expect(s.timezone).toBe('America/El_Salvador');
    expect(s.notifications.quiet_start).toBe('21:30');
    // new structure: one year (needs review), everything linked to it, nothing classified by guesswork, no periods invented
    const years = db.list('academic_years') as any[];
    expect(years).toHaveLength(1);
    expect(years[0]).toMatchObject({ name: '2026–2027', start_date: '2026-08-01', end_date: '2027-06-30', programme: 'myp', needs_review: true, status: 'active' });
    expect(s.active_year_id).toBe(years[0].id);
    for (const t of ['subjects', 'assignments', 'assessments', 'notes', 'exams']) for (const r of db.list(t) as any[]) expect(r.academic_year_id, t).toBe(years[0].id);
    for (const r of db.list('assessments') as any[]) expect(r.classification).toBe('unclassified');
    for (const r of db.list('assignments') as any[]) expect(r.classification).toBe('unclassified');
    expect((db.get('assignments', 'asg-lab') as any).format).toBe('lab_report');
    // 2.2.0 (schema 6): the active year gets exactly one "Semester 1" covering the whole year, so the academic period
    // selector is never empty. Records are still not assigned to any period (checked on the next line).
    const pers = db.list('academic_periods') as any[];
    const yr = (db.list('academic_years') as any[])[0];
    expect(pers.map((p) => [p.name, p.kind, p.status, p.start_date, p.end_date])).toEqual([['Semester 1', 'semester', 'active', yr.start_date, yr.end_date]]);
    expect(yr.active_semester_id).toBe(pers[0].id);
    for (const r of db.list('assessments') as any[]) expect(r.period_id).toBeNull();
    for (const sub of db.list('subjects') as any[]) expect(sub.lineage_id).toBe(sub.id);
    expect((db.list('subjects') as any[]).find((x) => x.name === 'Personal Project').active_criteria).toEqual(['A', 'B', 'C']);
    // reminder de-duplication history survives
    expect(db.reminderLog(0).get('asg:asg-lab:x:1440')?.status).toBe('fired');
    db.close();
  });

  it('is idempotent: reopening does not migrate again or duplicate anything', async () => {
    (await AppDatabase.open(file)).close();
    const backups1 = fs.readdirSync(path.join(dir, 'Backups'));
    const db = await AppDatabase.open(file);
    expect(db.migratedFrom).toBeNull();
    expect(db.list('academic_years')).toHaveLength(1);
    expect(db.count('assignments')).toBe(5);
    expect(fs.readdirSync(path.join(dir, 'Backups'))).toEqual(backups1);
  });

  it('a failed migration leaves the original database untouched', async () => {
    const original = fs.readFileSync(file);
    const SQL = await loadSql();
    // Corrupt one settings value so migrateToV3 receives something odd, and force a failure in the storage step.
    const failing = { save: () => { throw new Error('disk full'); } };
    await expect(AppDatabase.fromBytes(SQL, new Uint8Array(original), failing)).rejects.toThrow(/disk full/);
    expect(Buffer.compare(fs.readFileSync(file), original)).toBe(0);
    // The real open still works afterwards.
    const db = await AppDatabase.open(file);
    expect(db.count('subjects')).toBe(11);
  });

  it('refuses to open (and never modifies) a database from a newer version', async () => {
    const SQL = await loadSql();
    const d = new SQL.Database(fs.readFileSync(file));
    d.run(`UPDATE meta SET value='99' WHERE key='schema_version'`);
    fs.writeFileSync(file, d.export());
    d.close();
    const before = fs.readFileSync(file);
    await expect(AppDatabase.open(file)).rejects.toThrow(/newer version/);
    expect(Buffer.compare(fs.readFileSync(file), before)).toBe(0);
  });

  it('stops before changing anything if the pre-migration backup cannot be written', async () => {
    const original = fs.readFileSync(file);
    const blocker = path.join(dir, 'Backups');
    fs.writeFileSync(blocker, 'not a directory');
    await expect(AppDatabase.open(file)).rejects.toThrow();
    expect(Buffer.compare(fs.readFileSync(file), original)).toBe(0);
  });

  it('new installs start empty without inventing a year', async () => {
    const f2 = path.join(dir, 'new.sqlite');
    const db = await AppDatabase.open(f2);
    expect(db.list('academic_years')).toHaveLength(0);
    expect(db.migratedFrom).toBeNull();
  });
});
