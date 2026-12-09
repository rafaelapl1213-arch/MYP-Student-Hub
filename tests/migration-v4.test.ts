import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { AppDatabase, loadSql } from '../electron/db';
import { SCHEMA_VERSION } from '../shared/db-core';
import { activeSemester, semesterFor, semesterAssessments, checkSemesterId, yearSemesters } from '../shared/semesters';
import { reportPoints, latestOfficial, REPORT_CATEGORY } from '../shared/gpa';
import { seasonEvents, seasonOn } from '../shared/examseason';
import { lessonsForDate, examReplacesLessons } from '../shared/timetable';
import { runAchievementSync } from '../shared/achievements';
import { studyIntervals, studyStats } from '../shared/companions';

// Written by the UNCHANGED 2.1.0 code (MYP-Student-Hub-2.1.0-source.tar.gz, SHA-256 afccad0b…77bd): the 2.0.1 fixture
// upgraded by 2.1.0, plus 2.1.0 data — semesters and an interim period, assessments with and without a period (one dated
// before the year starts, one inside Semester 2), a teacher confirmation without a semester, an interim report, a past
// year with an official report, a time block, a legacy exam-session event, an exam, focus logs (incl. a break and a
// manual log), a completed and a cancelled study session, and a catch-up assessment. Generator: GENERATOR-2.1.0.ts.txt.
const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'v2.1.0-data');
let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'MYP Student Hub 2.1.0 ñ '));
  file = path.join(dir, 'myp-student-hub.sqlite');
  fs.copyFileSync(path.join(FIXTURE_DIR, 'myp-student-hub.sqlite'), file);
  fs.cpSync(path.join(FIXTURE_DIR, 'Resources'), path.join(dir, 'Resources'), { recursive: true });
});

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
const activeYear = (db: AppDatabase) => (db.list('academic_years') as any[]).find((y) => y.id === db.getSettings().active_year_id);

describe('upgrade from 2.1.0 (schema 5) to 2.2.0 (schema 6)', () => {
  it('the fixture really is a populated 2.1.0 database', async () => {
    const r = await rawDump(fs.readFileSync(file));
    expect(r.version).toBe(5);
    expect(Object.keys(r.tables.time_blocks)).toHaveLength(1);
    expect(Object.keys(r.tables.reports)).toHaveLength(3);
    expect(r.tables.achievements).toBeUndefined();
  });

  it('keeps every existing row and column value byte-for-byte, with a verified backup', async () => {
    const original = fs.readFileSync(file);
    const before = await rawDump(original);
    const db = await AppDatabase.open(file);
    expect(db.schemaVersion).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(6);
    expect(db.migratedFrom).toBe(5);
    expect(path.basename(db.preMigrationBackup!)).toMatch(/^pre-migration-schema5-to-6-/);
    expect(Buffer.compare(fs.readFileSync(db.preMigrationBackup!), original)).toBe(0);
    db.close();
    const after = await rawDump(fs.readFileSync(file));
    for (const [t, rows] of Object.entries(before.tables)) {
      if (t === 'meta') continue;
      expect(Object.keys(after.tables[t] ?? {}).sort(), `rows of ${t}`).toEqual(Object.keys(rows).sort());
      for (const [id, row] of Object.entries(rows)) for (const [c, v] of Object.entries(row)) expect(after.tables[t][id][c], `${t}.${id}.${c}`).toEqual(v);
    }
    expect(after.tables.achievements).toEqual({});
  });

  it('the active year gets its current semester without reassigning any record; Semester 2 is not started by date', async () => {
    const before = await rawDump(fs.readFileSync(file));
    const db = await AppDatabase.open(file);
    const year = activeYear(db);
    const periods = db.list('academic_periods') as any[];
    const sems = yearSemesters(periods, year.id);
    expect(sems.map((s) => s.name)).toEqual(['Semester 1', 'Semester 2']);
    expect(activeSemester(year, periods)!.name).toBe('Semester 1');
    expect(year.active_semester_id).toBe(sems[0].id);
    expect(sems[1].status ?? null).toBeNull(); // not started, even though its dates are set
    // Stored period links are exactly as 2.1.0 left them (null stays null: nothing silently reclassified).
    for (const a of db.list('assessments') as any[]) expect(a.period_id ?? null, a.title).toEqual(before.tables.assessments[a.id].period_id ?? null);
    // How each one is SHOWN: inside S1 → S1; dated in S2 (not started) → not S1's evidence by its own date, so shown
    // with the first started semester rather than being lost; before the year starts → first started semester.
    const asm = (db.list('assessments') as any[]).filter((a) => a.academic_year_id === year.id);
    const t = (s: string) => asm.find((a) => a.title.startsWith(s));
    expect(semesterFor({ period_id: t('Stoichiometry').period_id, date: t('Stoichiometry').date }, year, periods)).toBe(sems[0].id);
    expect(semesterFor({ period_id: t('Kinematics').period_id, date: t('Kinematics').date }, year, periods)).toBe(sems[0].id);
    const shown = semesterAssessments(asm, year, periods, sems[0].id).map((a) => a.title);
    expect(shown).toEqual(expect.arrayContaining([t('Stoichiometry').title, t('Kinematics').title, t('Lab report draft').title, t('Planned practical').title]));
    db.close();
  });

  it('a 2.1.0 teacher confirmation (no semester) belongs to the semester of its date', async () => {
    const db = await AppDatabase.open(file);
    const year = activeYear(db);
    const periods = db.list('academic_periods') as any[];
    const gc = (db.list('grade_checks') as any[])[0];
    expect(gc.period_id ?? null).toBeNull();
    expect(checkSemesterId(gc, year, periods)).toBe(activeSemester(year, periods)!.id);
    db.close();
  });

  it('reports keep their kind: the interim is a checkpoint, the past-year semester report is official history', async () => {
    const db = await AppDatabase.open(file);
    const reps = db.list('reports') as any[];
    for (const r of reps) { expect(r.invalid).toBe(false); expect(r.season_id ?? null).toBeNull(); }
    const pts = reportPoints(reps, db.list('academic_years') as any[], () => 1);
    const interim = pts.find((p) => p.report.report_type === 'interim1')!;
    expect(REPORT_CATEGORY[interim.report.report_type]).toBe('interim');
    expect(pts.find((p) => p.report.title === 'Grade 9 Semester 2')!.category).toBe('semester');
    expect(latestOfficial(pts)!.report.report_type).toBe('interim1');
    db.close();
  });

  it('2.1.0 exam sessions and exam-season labels behave exactly as in 2.1.0 (no season changes the timetable until the student sets one up)', async () => {
    const db = await AppDatabase.open(file);
    const periods = db.list('academic_periods') as any[];
    // 2.1.0's default "End-of-year examinations" period was only a label: it must not start hiding lessons or pausing Week A/B.
    const legacy = periods.filter((p) => p.kind === 'exam_season');
    expect(legacy.map((p) => [p.name, p.display_mode ?? null, p.schedule_items])).toEqual([['End-of-year examinations', null, []]]);
    expect(seasonEvents(periods)).toEqual([]);
    expect(seasonOn(periods, legacy[0].start_date)).toBeNull();
    const ev = (db.list('events') as any[]).filter((e) => e.kind === 'exam_session');
    expect(ev.length).toBeGreaterThan(0);
    // As in 2.1.0: a session event hides lessons only when it was set to show the exam timetable instead.
    const year = activeYear(db);
    const tts = (db.list('timetables') as any[]).filter((t) => t.academic_year_id === year.id && t.active);
    const mid = ev.find((e) => e.title === 'Mid-year exams')!;
    expect(mid.exam_display ?? null).toBeNull();
    expect(examReplacesLessons('2027-01-19', [mid] as any)).toBe(false);
    expect(lessonsForDate(tts, '2027-01-19', [mid] as any, year.schedule).filter((l) => l.kind === 'lesson').length).toBeGreaterThan(0);
    expect(examReplacesLessons('2027-01-19', [{ ...mid, exam_display: 'instead' }] as any)).toBe(true);
    expect(lessonsForDate(tts, '2027-01-19', [{ ...mid, exam_display: 'instead' }] as any, year.schedule).filter((l) => l.kind === 'lesson')).toEqual([]);
    db.close();
  });

  it('study history feeds Atlas (break and cancelled session excluded, manual flagged); achievements are derived, dated historically and idempotent', async () => {
    const db = await AppDatabase.open(file);
    const st = studyStats(studyIntervals(db.list('focus_logs') as any[], db.list('study_sessions') as any[], 'Europe/Madrid'), 'Europe/Madrid', Date.parse('2026-12-07T12:00:00Z'));
    expect(st.manualMinutes).toBeGreaterThanOrEqual(45);
    const n0 = db.list('achievements').length;
    const r = runAchievementSync(db as any, Date.parse('2026-12-07T12:00:00Z'));
    expect(r.created).toEqual(expect.arrayContaining(['first_focus', 'semester_complete', 'academic_historian']));
    const rows = db.list('achievements') as any[];
    expect(rows.length).toBe(n0 + r.created.length);
    const hist = rows.find((x) => x.key === 'academic_historian');
    expect([hist.earned_on, hist.historical]).toEqual(['2026-06-20', true]);
    expect(rows.every((x) => x.id === `ach-${x.key}`)).toBe(true);
    expect(runAchievementSync(db as any, Date.parse('2026-12-07T12:00:00Z')).created).toEqual([]);
    db.close();
  });

  it('is idempotent and a failed migration leaves the 2.1.0 file untouched', async () => {
    const original = fs.readFileSync(file);
    const SQL = await loadSql();
    await expect(AppDatabase.fromBytes(SQL, new Uint8Array(original), { save: () => { throw new Error('disk full'); } })).rejects.toThrow(/disk full/);
    expect(Buffer.compare(fs.readFileSync(file), original)).toBe(0);
    (await AppDatabase.open(file)).close();
    const db = await AppDatabase.open(file);
    expect(db.migratedFrom).toBeNull();
    expect((db.list('academic_periods') as any[]).filter((p) => p.name === 'Semester 1' && p.academic_year_id === activeYear(db).id)).toHaveLength(1);
    db.close();
  });
});
