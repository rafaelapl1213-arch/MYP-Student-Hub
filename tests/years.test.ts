import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppDatabase } from '../electron/db';
import { yearSummary, finishYear, startYear, inYear, coreForYear, unlockYear, activateYear } from '../shared/years';
import { cumulativeGpa } from '../shared/grading';
import { defaultPeriodTemplate } from '../shared/periods';

let db: AppDatabase;
beforeEach(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myp-years-'));
  fs.copyFileSync(path.join(__dirname, 'fixtures/v1.0.0-populated.sqlite'), path.join(dir, 'db.sqlite'));
  db = await AppDatabase.open(path.join(dir, 'db.sqlite'));
});

describe('academic year lifecycle', () => {
  it('summarises unresolved work before finishing', () => {
    const y = (db.list('academic_years') as any[])[0];
    const s = yearSummary(db, y.id);
    expect(s.unresolved.openAssignments.map((a) => a.id).sort()).toEqual(['asg-essay', 'asg-hw', 'asg-test']);
    expect(s.unresolved.unclassified).toBeGreaterThan(0);
    expect(s.counts.subjects).toBe(11);
  });

  it('finishing requires a verified backup, archives without deleting, and makes the year read-only', () => {
    const y = (db.list('academic_years') as any[])[0];
    const before = db.counts();
    expect(() => finishYear(db, y.id, '')).toThrow(/backup/);
    finishYear(db, y.id, '/Backups/manual-x.json');
    expect(db.counts()).toEqual(before);
    expect((db.get('academic_years', y.id) as any).status).toBe('archived');
    expect(db.getSettings().active_year_id).toBeNull();
    expect(() => db.update('assignments', 'asg-essay', { title: 'changed' })).toThrow(/read-only/);
    expect(() => db.remove('assessments', 'as-1')).toThrow(/read-only/);
    expect(() => db.create('notes', { title: 'x', academic_year_id: y.id })).toThrow(/read-only/);
    expect(() => finishYear(db, y.id, 'b')).toThrow(/already archived/);
    // explicit unlock allows corrections, then lock again
    unlockYear(db, y.id, true);
    db.update('assignments', 'asg-essay', { title: 'corrected' });
    unlockYear(db, y.id, false);
    expect(() => db.update('assignments', 'asg-essay', { title: 'again' })).toThrow(/read-only/);
  });

  it('starting IBDP Year 1 gives a fresh workspace; history stays intact and separate', () => {
    const myp = (db.list('academic_years') as any[])[0];
    finishYear(db, myp.id, 'backup');
    const chemOld = (db.list('subjects') as any[]).find((s) => s.name === 'Chemistry');
    const dp1 = startYear(db, {
      name: '2027–2028', start_date: '2027-08-01', end_date: '2028-06-30', grade_level: 'Grade 11', programme: 'ibdp', programme_year: 1,
      periods: defaultPeriodTemplate('2027-08-01', '2028-06-30'),
      subjects: [{ name: 'Chemistry', level: 'HL', subject_group: 'Group 4', continues_subject_id: chemOld.id }, { name: 'Mathematics: Analysis and Approaches', level: 'SL', subject_group: 'Group 5' }],
      copy_resources_from: [chemOld.id],
    });
    expect(db.getSettings().active_year_id).toBe(dp1.id);
    expect(db.getSettings().nav.show_ib_core).toBe(true);
    expect(dp1.cohort_id).toMatch(/^cohort-/);
    const subjects = db.list('subjects') as any[];
    expect(inYear(subjects, dp1.id).map((s) => s.name)).toEqual(['Chemistry', 'Mathematics: Analysis and Approaches']);
    const chemNew = inYear(subjects, dp1.id)[0];
    expect(chemNew).toMatchObject({ level: 'HL', programme: 'ibdp', lineage_id: chemOld.lineage_id });
    expect(chemNew.id).not.toBe(chemOld.id);
    // old subject untouched, still MYP
    expect(db.get('subjects', chemOld.id)).toMatchObject({ programme: 'myp', academic_year_id: myp.id, level: null });
    expect(inYear(db.list('assignments') as any[], dp1.id)).toHaveLength(0); // fresh workspace
    expect(inYear(db.list('assignments') as any[], myp.id)).toHaveLength(5); // history preserved
    expect(inYear(db.list('notes') as any[], dp1.id).map((n) => n.tags)).toEqual([['bonding', 'from-previous-year']]);
    expect(inYear(db.list('academic_periods') as any[], dp1.id)).toHaveLength(5);
    // new records go to the active year automatically
    const a = db.create('assignments', { title: 'IA draft' }) as any;
    expect(a.academic_year_id).toBe(dp1.id);
  });

  it('prevents duplicate and overlapping years', () => {
    expect(() => startYear(db, { name: '2026–2027', start_date: '2027-08-01', end_date: '2028-06-30', grade_level: 'Grade 11', programme: 'ibdp' })).toThrow(/already exists/);
    expect(() => startYear(db, { name: 'Other', start_date: '2027-01-01', end_date: '2027-12-31', grade_level: 'Grade 11', programme: 'ibdp' })).toThrow(/still active/);
    expect(() => startYear(db, { name: 'Bad', start_date: '2028-01-01', end_date: '2027-12-31', grade_level: 'x', programme: 'myp' })).toThrow(/end after/);
  });

  it('DP Year 1 → Year 2 keeps the cohort so EE/CAS/TOK/IA progress carries forward', () => {
    finishYear(db, (db.list('academic_years') as any[])[0].id, 'b');
    const y1 = startYear(db, { name: 'DP1', start_date: '2027-08-01', end_date: '2028-06-30', grade_level: 'Grade 11', programme: 'ibdp', programme_year: 1, subjects: [{ name: 'Physics', level: 'HL' }] });
    const phys1 = inYear(db.list('subjects') as any[], y1.id)[0];
    db.create('core_items', { kind: 'ee', title: 'Extended Essay: projectile drag', cohort_id: y1.cohort_id, status: 'in_progress', milestones: [{ id: 'm1', title: 'RQ approved', due: null, done: true }] });
    db.create('core_items', { kind: 'cas', title: 'Beach clean-up', cohort_id: y1.cohort_id, hours: 12, strand: 'Service' });
    db.create('core_items', { kind: 'ia', title: 'Physics IA', cohort_id: y1.cohort_id, subject_id: phys1.id });
    finishYear(db, y1.id, 'b');
    const y2 = startYear(db, { name: 'DP2', start_date: '2028-08-01', end_date: '2029-06-30', grade_level: 'Grade 12', programme: 'ibdp', programme_year: 2, subjects: [{ name: 'Physics', level: 'HL', continues_subject_id: phys1.id }] });
    expect(y2.cohort_id).toBe(y1.cohort_id);
    const core = coreForYear(db.list('core_items') as any[], y2);
    expect(core.map((c) => c.kind).sort()).toEqual(['cas', 'ee', 'ia']);
    expect(core.find((c) => c.kind === 'ee').milestones[0].done).toBe(true);
    // A new MYP→DP transition gets a new cohort; a DP Year 1 restart does not reuse it either.
    expect(inYear(db.list('subjects') as any[], y2.id)[0].lineage_id).toBe(phys1.lineage_id);
  });

  it('switching back to a past year and cumulative GPA across years', () => {
    const myp = (db.list('academic_years') as any[])[0];
    db.update('academic_years', myp.id, { grade_level: 'Grade 10' });
    const maths = (db.list('subjects') as any[]).find((s) => s.name === 'Mathematics');
    db.create('reports', { title: 'S2', academic_year_id: myp.id, report_type: 'semester2', verified: true, entries: [{ id: 'e1', subject_name: 'Mathematics', subject_id: maths.id, myp_grade: 6 }, { id: 'e2', subject_name: 'History', subject_id: null, myp_grade: 4 }] });
    db.create('reports', { title: 'I1', academic_year_id: myp.id, report_type: 'interim1', verified: true, entries: [{ id: 'e3', subject_name: 'Mathematics', subject_id: maths.id, myp_grade: 2 }] });
    finishYear(db, myp.id, 'b');
    startYear(db, { name: 'DP1', start_date: '2027-08-01', end_date: '2028-06-30', grade_level: 'Grade 11', programme: 'ibdp', programme_year: 1 });
    const g = cumulativeGpa(db.list('reports') as any[], db.list('academic_years') as any[], () => 1);
    expect(g.gpa).toBe(3.5); // MYP 6 → 4, MYP 4 → 3; interim not double-counted
    activateYear(db, myp.id);
    expect(db.getSettings().active_year_id).toBe(myp.id);
  });
});
