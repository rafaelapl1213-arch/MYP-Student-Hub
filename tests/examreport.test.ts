import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppDatabase } from '../electron/db';
import { saveExamReport, setReportInvalid, findManualDuplicate, ExamReportError } from '../shared/examreport';
import { saveExamSeason } from '../shared/examseason';
import { parseReportText } from '../shared/import/parse';
import { reportPoints } from '../shared/gpa';
import { gpaReports } from '../shared/grading';
import { EXAM_ENTRY_DEFAULTS } from '../shared/schema';
import { semesterAssessments, activeSemester } from '../shared/semesters';

let db: AppDatabase;
let year: any;
beforeEach(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myp-exrep-'));
  fs.copyFileSync(path.join(__dirname, 'fixtures/v1.0.0-populated.sqlite'), path.join(dir, 'db.sqlite'));
  db = await AppDatabase.open(path.join(dir, 'db.sqlite'));
  year = (db.list('academic_years') as any[])[0];
  db.update('academic_years', year.id, { start_date: '2026-08-10', end_date: '2027-06-18', grade_level: 'Grade 10' });
});
const sid = (n: string) => (db.list('subjects') as any[]).find((s) => s.name.startsWith(n))!.id;
const entry = (name: string, o: any = {}) => ({ id: `e-${name}`, subject_name: name, subject_id: sid(name), myp_grade: null, ib_grade: null, mined: null, gpa: null, usa: null, effort: null, criteria: { A: null, B: null, C: null, D: null }, teacher: '', comment: '', confidence: 1, ...EXAM_ENTRY_DEFAULTS, ...o });
const setup = () => {
  const sem = activeSemester(db.get('academic_years', year.id) as any, db.list('academic_periods') as any[])!;
  const season = saveExamSeason(db as any, { academic_year_id: year.id, name: 'January exams', start_date: '2027-01-18', end_date: '2027-01-26', parent_id: sem.id, display_mode: 'replace', rotation: 'pause', resource_id: null, items: [
    { date: '2027-01-18', start: '08:00', end: '09:30', kind: 'exam', label: 'Mathematics Paper 1', subject_id: sid('Math'), room: '' },
    { date: '2027-01-19', start: '08:00', end: '09:30', kind: 'exam', label: 'Physics', subject_id: sid('Physics'), room: '' },
  ] }).season;
  const exam = (n: string) => (db.list('exams') as any[]).find((e) => e.season_id === season.id && e.subject_id === sid(n));
  return { sem, season, exam };
};
const mine = (rid: string) => (db.list('assessments') as any[]).filter((a) => a.report_id === rid);

describe('exam report parsing', () => {
  it('reads grade, score, percentage, criteria and the exam date; never invents criteria', () => {
    const d = parseReportText('Mathematics 6 25/32 78%\nA: 7 B: 6\nDate: 18/01/2027\nPhysics 5\nTotal 20/32', [{ id: 'm', name: 'Mathematics' }, { id: 'p', name: 'Physics' }]);
    const [m, p] = d.entries;
    expect([m.myp_grade, m.total, m.max_total, m.percent, m.exam_date]).toEqual([6, 25, 32, 78, '2027-01-18']);
    expect(m.criteria).toEqual({ A: 7, B: 6, C: null, D: null });
    expect([p.myp_grade, p.total, p.max_total]).toEqual([5, 20, 32]);
    expect(p.criteria).toEqual({ A: null, B: null, C: null, D: null });
  });
  it('rejects a score above its maximum', () => {
    const d = parseReportText('Mathematics 6 40/32', [{ id: 'm', name: 'Mathematics' }]);
    expect(d.entries[0].total).toBeNull();
    expect(d.issues.join(' ')).toMatch(/not a valid score/);
  });
});

describe('saving exam reports', () => {
  it('links report ↔ season ↔ exam ↔ subject ↔ semester; a counted result becomes exactly one assessment', () => {
    const { sem, season, exam } = setup();
    const r = saveExamReport(db as any, { academic_year_id: year.id, title: 'January exam report', issue_date: '2027-02-01', season_id: season.id, period_id: sem.id, resource_id: null, entries: [
      entry('Math', { myp_grade: 6, criteria: { A: 7, B: 6, C: null, D: null }, exam_date: '2027-01-18', contribution: 'new', exam_link: exam('Math').id }),
      entry('Physics', { myp_grade: 5, contribution: 'none', exam_link: exam('Physics').id }),
    ] });
    expect(r.created).toBe(1);
    expect(r.report.report_type).toBe('exam');
    expect([r.report.season_id, r.report.period_id]).toEqual([season.id, sem.id]);
    const a = mine(r.report.id);
    expect(a).toHaveLength(1);
    expect([a[0].subject_id, a[0].exam_id, a[0].period_id, a[0].classification, a[0].date]).toEqual([sid('Math'), exam('Math').id, sem.id, 'summative', '2027-01-18']);
    expect(a[0].levels).toEqual({ A: 7, B: 6, C: null, D: null });
    expect(r.report.entries.find((e: any) => e.subject_name === 'Math')!.assessment_id).toBe(a[0].id);
    // The result counts in its semester…
    expect(semesterAssessments(db.list('assessments') as any[], db.get('academic_years', year.id) as any, db.list('academic_periods') as any[], sem.id).some((x) => x.id === a[0].id)).toBe(true);
    // …and the report never enters a GPA.
    expect(gpaReports(db.list('reports') as any[], db.list('academic_years') as any[], 1).some((x) => x.id === r.report.id)).toBe(false);
    expect(reportPoints(db.list('reports') as any[], db.list('academic_years') as any[], () => 1).find((p) => p.report.id === r.report.id)!.gpa).toBeNull();
  });

  it('re-saving (correction) updates instead of duplicating, and unticking removes only what the report created', () => {
    const { sem, season } = setup();
    const input = (o: any) => ({ academic_year_id: year.id, title: 'Jan', issue_date: '2027-02-01', season_id: season.id, period_id: sem.id, resource_id: null, entries: [entry('Math', { criteria: { A: 5, B: null, C: null, D: null }, exam_date: '2027-01-18', ...o })] });
    const r1 = saveExamReport(db as any, input({ contribution: 'new' }));
    const r2 = saveExamReport(db as any, { ...input({ contribution: 'new', assessment_id: r1.report.entries[0].assessment_id, criteria: { A: 6, B: null, C: null, D: null } }), id: r1.report.id });
    expect(mine(r1.report.id)).toHaveLength(1);
    expect(mine(r1.report.id)[0].levels.A).toBe(6);
    expect(r2.created).toBe(0);
    const r3 = saveExamReport(db as any, { ...input({ contribution: 'none' }), id: r1.report.id });
    expect(r3.withdrawn).toBe(1);
    expect(mine(r1.report.id)).toHaveLength(0);
    expect((db.get('reports', r1.report.id) as any).entries[0].criteria.A).toBe(5); // official values stay on the report
  });

  it('detects a manual record of the same exam and links it instead of counting twice', () => {
    const { sem, season, exam } = setup();
    const manual = db.create('assessments', { subject_id: sid('Math'), title: 'Maths exam (my entry)', date: '2027-01-18', classification: 'summative', levels: { A: 7, B: 6, C: null, D: null }, academic_year_id: year.id }) as any;
    const before = db.list('assessments').length;
    expect(findManualDuplicate({ subject_id: sid('Math'), exam_date: '2027-01-18' }, exam('Math'), db.list('assessments') as any[])).toBe(manual.id);
    const r = saveExamReport(db as any, { academic_year_id: year.id, title: 'Jan', issue_date: null, season_id: season.id, period_id: sem.id, resource_id: null, entries: [entry('Math', { criteria: { A: 7, B: 6, C: null, D: null }, contribution: 'link', existing_assessment: manual.id, exam_link: exam('Math').id })] });
    expect(r.linked).toBe(1);
    expect(db.list('assessments').length).toBe(before);
    expect((db.get('assessments', manual.id) as any).exam_id).toBe(exam('Math').id);
    // Unlinking never deletes the student's own record.
    saveExamReport(db as any, { id: r.report.id, academic_year_id: year.id, title: 'Jan', issue_date: null, season_id: season.id, period_id: sem.id, resource_id: null, entries: [entry('Math', { contribution: 'none' })] });
    expect(db.get('assessments', manual.id)).toBeTruthy();
  });

  it('"update" replaces the levels of the existing record with the report’s levels', () => {
    const { sem, season } = setup();
    const manual = db.create('assessments', { subject_id: sid('Math'), title: 'Maths exam', date: '2027-01-18', classification: 'summative', levels: { A: 5, B: null, C: null, D: null }, academic_year_id: year.id }) as any;
    saveExamReport(db as any, { academic_year_id: year.id, title: 'Jan', issue_date: null, season_id: season.id, period_id: sem.id, resource_id: null, entries: [entry('Math', { criteria: { A: 7, B: 6, C: null, D: null }, contribution: 'update', existing_assessment: manual.id })] });
    expect((db.get('assessments', manual.id) as any).levels).toEqual({ A: 7, B: 6, C: null, D: null });
  });

  it('refuses to turn an overall grade into criteria, and changes nothing', () => {
    const { sem, season } = setup();
    const n = db.list('reports').length;
    expect(() => saveExamReport(db as any, { academic_year_id: year.id, title: 'Jan', issue_date: null, season_id: season.id, period_id: sem.id, resource_id: null, entries: [entry('Math', { myp_grade: 6, contribution: 'new' })] })).toThrow(ExamReportError);
    expect(db.list('reports').length).toBe(n);
  });

  it('marking as imported in error withdraws its results; restoring brings them back', () => {
    const { sem, season } = setup();
    const r = saveExamReport(db as any, { academic_year_id: year.id, title: 'Jan', issue_date: '2027-02-01', season_id: season.id, period_id: sem.id, resource_id: null, entries: [entry('Math', { criteria: { A: 7, B: null, C: null, D: null }, exam_date: '2027-01-18', contribution: 'new' })] });
    setReportInvalid(db as any, r.report.id, true);
    expect((db.get('reports', r.report.id) as any).invalid).toBe(true);
    expect(mine(r.report.id)).toHaveLength(0);
    expect(reportPoints(db.list('reports') as any[], db.list('academic_years') as any[], () => 1).some((p) => p.report.id === r.report.id)).toBe(false);
    setReportInvalid(db as any, r.report.id, false);
    expect(mine(r.report.id)).toHaveLength(1);
    expect(mine(r.report.id)[0].levels.A).toBe(7);
  });
});
