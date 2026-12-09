import { describe, it, expect } from 'vitest';
import { reportPoints, progressionPoints, latestOfficial, averageReportGpa, annualGpa, cumulativeFromYears, subjectAverage, effortTier, honourLevel, atLeast, hundredths } from '../shared/gpa';
import { cumulativeGpa, gpaReports } from '../shared/grading';
import { annualComparison } from '../shared/annual';

let n = 0;
const year = (id: string, grade: string, start: string, extra: any = {}) => ({ id, name: `${start.slice(0, 4)}–${+start.slice(0, 4) + 1}`, grade_level: grade, programme: 'myp', start_date: start, end_date: `${+start.slice(0, 4) + 1}-06-18`, status: 'active', active_semester_id: null, ...extra }) as any;
const entry = (name: string, g: number | null, extra: any = {}) => ({ id: `e${++n}`, subject_name: name, subject_id: `sub-${name}`, myp_grade: g, ib_grade: null, mined: null, gpa: null, usa: null, effort: null, percent: null, total: null, max_total: null, exam_date: null, contributes: false, assessment_id: null, criteria: { A: null, B: null, C: null, D: null }, teacher: '', comment: '', confidence: 1, ...extra });
const report = (yearId: string, type: string, grades: Record<string, number | null>, extra: any = {}) => ({ id: `r${++n}`, academic_year_id: yearId, period_id: null, report_type: type, title: type, issue_date: null, resource_id: null, entries: Object.entries(grades).map(([k, v]) => entry(k, v)), official_gpa: null, verified: true, counts_for_gpa: false, notes: '', season_id: null, invalid: false, ...extra }) as any;
const credits = () => 1;

// GPA via the school table: 7/6/5 → 4.0, 4 → 3.0, 3 → 2.0
const y9 = year('y9', 'Grade 9', '2025-08-11');
const y10 = year('y10', 'Grade 10', '2026-08-10');
const years = [y9, y10];

describe('GPA Overview calculations', () => {
  const reports = [
    report('y9', 'interim1', { Maths: 4, English: 5 }), // 3.5
    report('y9', 'semester1', { Maths: 4, English: 4 }), // 3.0
    report('y9', 'semester2', { Maths: 5, English: 4 }), // 3.5
    report('y9', 'exam', { Maths: 7, English: 7 }), // never a GPA
    report('y10', 'semester1', { Maths: 6, English: 3 }), // 3.0
  ];
  const pts = reportPoints(reports, years, credits);

  it('builds a chronological progression of real reports with labels; exam reports have no GPA', () => {
    expect(pts.map((p) => p.label)).toEqual(['Grade 9 Interim 1', 'Grade 9 Semester 1', 'Grade 9 Semester 2', 'Grade 9 Exams', 'Grade 10 Semester 1']);
    expect(pts.map((p) => p.gpa)).toEqual([3.5, 3, 3.5, null, 3]);
    expect(pts.map((p) => p.category)).toEqual(['interim', 'semester', 'semester', 'exam', 'semester']);
    expect(progressionPoints(pts)).toHaveLength(4);
    expect(latestOfficial(pts)!.label).toBe('Grade 10 Semester 1');
  });

  it('deltas compare with the previous non-exam report', () => {
    expect(pts[4].deltaGpa).toBe(-0.5); // vs Grade 9 Semester 2, not the exam report
    expect(pts[3].deltaGpa).toBeNull();
  });

  it('average report GPA uses semester reports only (interims and exams never double-count)', () => {
    const a = averageReportGpa(pts);
    expect(a.used.map((p) => p.label)).toEqual(['Grade 9 Semester 1', 'Grade 9 Semester 2', 'Grade 10 Semester 1']);
    expect(a.gpa).toBe(3.17);
  });

  it('annual GPA: estimated mean of both semesters, official from an end-of-year report, official-only waits', () => {
    expect(annualGpa(pts, 'y9', 'mean_semesters')).toMatchObject({ value: 3.25, kind: 'estimated' });
    expect(annualGpa(pts, 'y9', 'official_only')).toMatchObject({ value: null, kind: null });
    expect(annualGpa(pts, 'y10', 'mean_semesters')).toMatchObject({ value: null, kind: null }); // one semester is not an annual GPA
    const withEoy = reportPoints([...reports, report('y9', 'end_of_year', { Maths: 6, English: 4 })], years, credits);
    expect(annualGpa(withEoy, 'y9', 'mean_semesters')).toMatchObject({ value: 3.5, kind: 'official' });
  });

  it('cumulative GPA: years method averages annual GPAs and flags estimates; subjects method ignores exam reports', () => {
    const c = cumulativeFromYears(pts, years, 'mean_semesters', 9);
    expect(c.gpa).toBe(3.25);
    expect(c.estimated).toBe(true);
    expect(cumulativeFromYears(pts, years, 'mean_semesters', 10).gpa).toBeNull();
    expect(gpaReports(reports, years, 9).some((r) => r.report_type === 'exam')).toBe(false);
    expect(cumulativeGpa(reports, years, credits, 9).reports.every((r) => r.report_type !== 'exam')).toBe(true);
  });

  it('unverified or invalid reports are never used', () => {
    const p2 = reportPoints([report('y10', 'semester1', { Maths: 7 }, { verified: false }), report('y10', 'semester2', { Maths: 7 }, { invalid: true })], years, credits);
    expect(p2).toEqual([]);
  });

  it('missing subject grades are not zero', () => {
    expect(subjectAverage([entry('a', 6), entry('b', null)], 'myp')).toMatchObject({ average: 6, graded: 1, missing: 1, complete: false, all7: false });
    expect(subjectAverage([entry('a', 7), entry('b', 7)], 'myp')).toMatchObject({ complete: true, all7: true });
  });
});

describe('thresholds compare exact hundredths', () => {
  it('effort tiers: Bronze 3.60, Silver 3.80, Gold 4.00', () => {
    expect(effortTier(3.59)).toBeNull();
    expect(effortTier(3.6)).toBe('bronze');
    expect(effortTier(3.7999)).toBe('silver'); // rounds to 3.80 in hundredths
    expect(effortTier(3.79)).toBe('bronze');
    expect(effortTier(3.8)).toBe('silver');
    expect(effortTier(3.99)).toBe('silver');
    expect(effortTier(4)).toBe('gold');
    expect(effortTier(null)).toBeNull();
    expect(effortTier(0.1 * 3 * 12)).toBe('bronze'); // 3.6000000000000005
  });
  it('honour levels: 6.00 / 6.50 / 6.75', () => {
    expect(honourLevel(5.99)).toBeNull();
    expect(honourLevel(6)).toBe('honor');
    expect(honourLevel(6.49)).toBe('honor');
    expect(honourLevel(6.5)).toBe('high');
    expect(honourLevel(6.75)).toBe('excellence');
    expect(honourLevel(20 / 3)).toBe('high'); // 6.67
  });
  it('hundredths are integers', () => {
    expect(hundredths(3.6)).toBe(360);
    expect(atLeast(3.595, 3.6)).toBe(true); // 3.595 → 360 hundredths (round half up)
    expect(atLeast(3.594, 3.6)).toBe(false);
  });
});

describe('annual comparison (S1 vs S2)', () => {
  const y = year('y', 'Grade 10', '2026-08-10', { active_semester_id: 's2' });
  const periods = [
    { id: 's1', academic_year_id: 'y', name: 'Semester 1', kind: 'semester', start_date: '2026-08-10', end_date: '2027-01-26', parent_id: null, status: 'completed', sort_order: 0 },
    { id: 's2', academic_year_id: 'y', name: 'Semester 2', kind: 'semester', start_date: '2027-01-27', end_date: '2027-06-18', parent_id: null, status: 'active', sort_order: 1 },
  ] as any[];
  const subj = (id: string, name: string, target: number | null = null) => ({ id, name, academic_year_id: 'y', archived: false, active_criteria: ['A', 'B', 'C', 'D'], target_grade: target }) as any;
  const subjects = [subj('m', 'Maths', 6), subj('e', 'English')];
  const a = (subject_id: string, date: string, levels: any) => ({ id: `a${++n}`, subject_id, date, levels: { A: null, B: null, C: null, D: null, ...levels }, max_levels: {}, source: 'assessment', classification: 'summative', period_id: null, academic_year_id: 'y', created_at: date }) as any;
  const assessments = [
    a('m', '2026-10-01', { A: 4, B: 3, C: 4, D: 4 }), // 15/32 → 4
    a('m', '2027-03-01', { A: 7, B: 6, C: 6, D: 6 }), // 25/32 → 6
    a('e', '2026-10-01', { A: 6, B: 6, C: 6, D: 6 }),
  ];
  const opts = { method: 'mean' as const, includeUnclassified: true, includeFormativeSupport: false };

  it('compares estimates when no reports exist, per criterion, and S2 never inherits S1 evidence', () => {
    const rows = annualComparison({ year: y, periods, subjects, assessments, reports: [], opts });
    const m = rows.find((r) => r.subject.id === 'm')!;
    expect([m.s1.estimate, m.s2.estimate, m.change, m.basis]).toEqual([4, 6, 2, 'estimate']);
    expect(m.criteriaChange).toEqual({ A: 3, B: 3, C: 2, D: 2 });
    const e = rows.find((r) => r.subject.id === 'e')!;
    expect(e.s2.estimate).toBeNull(); // no Semester 2 evidence: missing, not zero
    expect(e.change).toBeNull();
  });

  it('uses official grades when both semester reports exist (e.g. Maths 3 → 6 = +3) and never compares official with estimate', () => {
    const r1 = report('y', 'semester1', { Maths: 3 }, { entries: [entry('Maths', 3, { subject_id: 'm' })] });
    const r2 = report('y', 'semester2', {}, { entries: [entry('Maths', 6, { subject_id: 'm' })] });
    const rows = annualComparison({ year: y, periods, subjects, assessments, reports: [r1, r2], opts });
    const m = rows.find((r) => r.subject.id === 'm')!;
    expect([m.s1.official, m.s2.official, m.change, m.basis]).toEqual([3, 6, 3, 'official']);
    const onlyS1 = annualComparison({ year: y, periods, subjects, assessments, reports: [r1], opts }).find((r) => r.subject.id === 'm')!;
    expect(onlyS1.change).toBeNull(); // official S1 vs estimated S2 is not compared
  });

  it('flags persistent weaknesses (≤4 in both semesters, or lowest both times)', () => {
    const extra = [a('e', '2027-03-02', { A: 7, B: 7, C: 5, D: 7 }), a('e', '2026-10-02', { A: 6, B: 6, C: 4, D: 6 })];
    const rows = annualComparison({ year: y, periods, subjects, assessments: [...assessments, ...extra], reports: [], opts });
    expect(rows.find((r) => r.subject.id === 'e')!.weaknesses).toEqual(['C']);
  });
});
