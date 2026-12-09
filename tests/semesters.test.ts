import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppDatabase } from '../electron/db';
import { activeSemester, visibleSemesters, semesterFor, inSemester, startNextSemester, undoSemesterStart, transitionReview, suggestAcademicPeriod, reportSemesterId, yearSemesters, semesterTitle, semesterAssessments, checkSemesterId } from '../shared/semesters';
import { predictSubject } from '../shared/grading';

let db: AppDatabase;
let year: any;
const y = () => db.get('academic_years', year.id) as any;
const P = () => db.list('academic_periods') as any[];
const opts = { method: 'mean' as const, includeUnclassified: true, includeFormativeSupport: false };

beforeEach(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myp-sem-'));
  fs.copyFileSync(path.join(__dirname, 'fixtures/v1.0.0-populated.sqlite'), path.join(dir, 'db.sqlite'));
  db = await AppDatabase.open(path.join(dir, 'db.sqlite'));
  year = (db.list('academic_years') as any[])[0];
  db.update('academic_years', year.id, { start_date: '2026-08-10', end_date: '2027-06-18', grade_level: 'Grade 10' });
});

const physics = () => (db.list('subjects') as any[]).find((s) => s.name.startsWith('Physics'));
const grade = (date: string, levels: Record<string, number | null>, extra: any = {}) =>
  db.create('assessments', { title: `Test ${date}`, subject_id: physics().id, date, classification: 'summative', source: 'assessment', levels: { A: null, B: null, C: null, D: null, ...levels }, academic_year_id: year.id, ...extra }) as any;

describe('semesters', () => {
  it('a year starts in Semester 1; Semester 2 is not created or shown before the student starts it', () => {
    const sems = yearSemesters(P(), year.id);
    expect(sems.map((s) => s.name)).toEqual(['Semester 1']);
    expect(activeSemester(y(), P())!.id).toBe(sems[0].id);
    expect(visibleSemesters(y(), P(), []).map((s) => s.name)).toEqual(['Semester 1']);
    expect(semesterTitle(activeSemester(y(), P()), y())).toBe('Semester 1 — Grade 10');
  });

  it('a date in February does not switch semesters by itself', () => {
    const s1 = activeSemester(y(), P())!;
    expect(semesterFor({ date: '2027-02-20' }, y(), P())).toBe(s1.id);
    expect(suggestAcademicPeriod(y(), P(), '2027-02-20')!.id).toBe(s1.id);
  });

  it('an interim is a checkpoint inside Semester 1: evidence before and after it keeps counting', () => {
    const s1 = activeSemester(y(), P())!;
    const i1 = db.create('academic_periods', { academic_year_id: year.id, name: 'Interim 1', kind: 'interim', start_date: '2026-08-10', end_date: '2026-10-10', parent_id: s1.id }) as any;
    db.create('reports', { academic_year_id: year.id, period_id: i1.id, report_type: 'interim1', title: 'Interim 1', verified: true });
    const mine = new Set([grade('2026-09-15', { A: 5 }, { period_id: i1.id }).id, grade('2026-11-20', { A: 7 }).id]);
    expect(activeSemester(y(), P())!.id).toBe(s1.id);
    const ev = inSemester(db.list('assessments') as any[], y(), P(), s1.id).filter((a) => mine.has(a.id));
    expect(ev).toHaveLength(2);
    expect(predictSubject(ev, physics(), opts).perCriterion.find((c) => c.criterion === 'A')!.average).toBe(6);
    expect(reportSemesterId(db.list('reports')[0] as any, P())).toBe(s1.id);
  });

  it('Start Semester 2: Semester 1 is preserved, Semester 2 starts unassessed, reviewed records move, undo restores exactly', () => {
    const s1 = activeSemester(y(), P())!;
    const g1 = grade('2026-10-01', { A: 6, B: 7, C: 7, D: 8 });
    const g2 = grade('2027-01-29', { A: 4 }); // dated after the chosen start, unassigned
    const pinned = grade('2027-01-30', { B: 5 }, { period_id: s1.id }); // explicitly Semester 1
    const upcoming = db.create('assignments', { title: 'Physics lab report', item_type: 'assessment', subject_id: physics().id, due_date: '2027-02-10', academic_year_id: year.id }) as any;
    const meeting = db.create('events', { title: 'Club', kind: 'club', start: '2027-02-02T15:00', end: '2027-02-02T16:00', academic_year_id: year.id }) as any;
    const before = JSON.stringify([db.get('assessments', g1.id), db.get('events', meeting.id)]);

    const review = transitionReview(y(), P(), '2027-01-27', { assessments: db.list('assessments') as any[], assignments: db.list('assignments') as any[] });
    expect(review.find((r) => r.id === g2.id)!.move).toBe(true);
    expect(review.find((r) => r.id === pinned.id)!.move).toBe(false);
    expect(review.find((r) => r.id === upcoming.id)!.move).toBe(true);
    expect(review.find((r) => r.id === g1.id)).toBeUndefined();

    const snapshot = { periods: JSON.stringify(P()), asm: JSON.stringify(db.list('assessments')), asg: JSON.stringify(db.list('assignments')) };
    const r = startNextSemester(db as any, year.id, { startDate: '2027-01-27', move: review.filter((x) => x.move).map(({ table, id }) => ({ table, id })) });
    const s2 = r.semester;
    expect(s2.name).toBe('Semester 2');
    expect(y().active_semester_id).toBe(s2.id);
    const s1After = db.get('academic_periods', s1.id) as any;
    expect([s1After.status, s1After.end_date]).toEqual(['completed', '2027-01-26']);
    expect(JSON.stringify([db.get('assessments', g1.id), db.get('events', meeting.id)])).toBe(before);
    expect(db.list('subjects').length).toBe(11);

    const created = new Set([g1.id, g2.id, pinned.id]);
    const asm = (db.list('assessments') as any[]).filter((a) => created.has(a.id));
    expect(inSemester(asm, y(), P(), s1.id).map((a) => a.id).sort()).toEqual([g1.id, pinned.id].sort());
    expect(inSemester(asm, y(), P(), s2.id).map((a) => a.id)).toEqual([g2.id]);
    expect((db.get('assignments', upcoming.id) as any).period_id).toBe(s2.id);
    // Semester 2 criteria start blank unless Semester 2 evidence exists (no zeros).
    const s2pred = predictSubject(inSemester(asm, y(), P(), s2.id).filter((a) => a.id !== g2.id), physics(), opts);
    expect(s2pred.perCriterion.every((c) => c.value === null)).toBe(true);
    expect(visibleSemesters(y(), P(), []).map((s) => s.name)).toEqual(['Semester 1', 'Semester 2']);
    // New records after the start date are suggested for Semester 2.
    expect(suggestAcademicPeriod(y(), P(), '2027-03-01')!.id).toBe(s2.id);
    expect(suggestAcademicPeriod(y(), P(), '2026-12-01')!.id).toBe(s1.id);

    // Accidental duplicate start is refused and changes nothing.
    const mid = JSON.stringify(P());
    expect(() => startNextSemester(db as any, year.id, { startDate: '2027-02-01', move: [] })).toThrow(/already|after the current/);
    expect(JSON.stringify(P())).toBe(mid);

    const u = undoSemesterStart(db as any, year.id);
    expect(u.restored).toBe(2);
    const strip = (rows: any[]) => rows.map(({ updated_at, ...x }) => x);
    expect(strip(P())).toEqual(strip(JSON.parse(snapshot.periods)));
    expect(strip(db.list('assessments') as any[])).toEqual(strip(JSON.parse(snapshot.asm)));
    expect(strip(db.list('assignments') as any[])).toEqual(strip(JSON.parse(snapshot.asg)));
    expect(y().active_semester_id).toBe(s1.id);
    expect(() => undoSemesterStart(db as any, year.id)).toThrow(/nothing|no semester start/i);
  });

  it('uses an existing (template) Semester 2 instead of creating a duplicate; pre-assigned records stay in it', () => {
    const s1 = activeSemester(y(), P())!;
    db.update('academic_periods', s1.id, { end_date: '2027-01-15' });
    const s2 = db.create('academic_periods', { academic_year_id: year.id, name: 'Semester 2', kind: 'semester', start_date: '2027-01-16', end_date: '2027-06-18' }) as any;
    const early = grade('2027-03-01', { C: 6 }, { period_id: s2.id });
    expect(visibleSemesters(y(), P(), []).map((s) => s.id)).toEqual([s1.id]);
    // Before the switch, a February record without a period still belongs to Semester 1.
    expect(semesterFor({ date: '2027-02-01' }, y(), P())).toBe(s1.id);
    expect(semesterFor({ period_id: early.period_id, date: early.date }, y(), P())).toBe(s2.id);
    startNextSemester(db as any, year.id, { startDate: '2027-01-27', move: [] });
    expect(yearSemesters(P(), year.id)).toHaveLength(2);
    const s2After = db.get('academic_periods', s2.id) as any;
    expect([s2After.status, s2After.start_date]).toEqual(['active', '2027-01-27']);
    expect((db.get('academic_periods', s1.id) as any).end_date).toBe('2027-01-15');
    expect((db.get('assessments', early.id) as any).period_id).toBe(s2.id);
    undoSemesterStart(db as any, year.id);
    expect((db.get('academic_periods', s2.id) as any).start_date).toBe('2027-01-16');
    expect((db.get('academic_periods', s2.id) as any).status).toBeNull();
  });

  it('a bad start date is refused inside the transaction and nothing changes', () => {
    const before = JSON.stringify([P(), y()]);
    expect(() => startNextSemester(db as any, year.id, { startDate: '2026-07-01', move: [] })).toThrow(/start date/);
    expect(() => startNextSemester(db as any, year.id, { startDate: '2027-09-01', move: [] })).toThrow(/start date/);
    expect(JSON.stringify([P(), y()])).toBe(before);
  });

  it('undo keeps Semester 2 (as planned) when grades were already entered into it', () => {
    const { semester } = startNextSemester(db as any, year.id, { startDate: '2027-01-27', move: [] });
    grade('2027-02-05', { A: 6 }, { period_id: semester.id });
    const u = undoSemesterStart(db as any, year.id);
    expect(u.keptRecords).toBe(1);
    expect((db.get('academic_periods', semester.id) as any).status).toBe('planned');
    expect(visibleSemesters(y(), P(), []).map((s) => s.name)).toEqual(['Semester 1']);
  });

  it('current-semester evidence: Semester 2 starts blank, Semester 1 confirmations do not decide Semester 2', () => {
    const s1 = activeSemester(y(), P())!;
    const early = grade('2026-07-30', { A: 3 }); // dated before the year: still counts while only Semester 1 exists
    const g1 = grade('2026-10-01', { A: 6 });
    const mine = (rows: any[]) => rows.filter((a) => a.id === early.id || a.id === g1.id || a.title.startsWith('S2'));
    expect(mine(semesterAssessments(db.list('assessments') as any[], y(), P(), s1.id)).map((a) => a.id).sort()).toEqual([early.id, g1.id].sort());
    const legacy = db.create('grade_checks', { subject_id: physics().id, academic_year_id: year.id, status: 'confirmed', confirmed_on: '2026-11-02' }) as any;
    expect(checkSemesterId(legacy, y(), P())).toBe(s1.id);
    const s2 = startNextSemester(db as any, year.id, { startDate: '2027-01-27', move: [] }).semester;
    expect(mine(semesterAssessments(db.list('assessments') as any[], y(), P(), s2.id))).toEqual([]);
    expect(predictSubject(mine(semesterAssessments(db.list('assessments') as any[], y(), P(), s2.id)), physics(), opts).conversion.myp).toBeNull();
    grade('2027-02-03', { A: 4 }, { title: 'S2 quiz' });
    const s2rows = mine(semesterAssessments(db.list('assessments') as any[], y(), P(), s2.id));
    expect(s2rows.map((a) => a.title)).toEqual(['S2 quiz']);
    // Semester 1 history unchanged (the pre-year record stays with Semester 1 and never leaks into Semester 2).
    expect(mine(semesterAssessments(db.list('assessments') as any[], y(), P(), s1.id)).map((a) => a.id).sort()).toEqual([early.id, g1.id].sort());
    expect(checkSemesterId(legacy, y(), P())).toBe(s1.id);
    expect(checkSemesterId({ period_id: s2.id }, y(), P())).toBe(s2.id);
  });
});
