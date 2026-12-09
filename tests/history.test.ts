import { describe, it, expect } from 'vitest';
import { academicYearSchema, reportSchema } from '../shared/schema';
import { historyRows, subjectAcrossYears, duplicateReport } from '../shared/grading';

const base = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
const Y = (id: string, start: string, grade: string, programme = 'myp', status = 'archived') => academicYearSchema.parse({ id, ...base, name: id, start_date: start, end_date: start.replace(/^(\d+)-08/, (_, y) => `${+y + 1}-06`), grade_level: grade, programme, status });
const E = (name: string, myp: number | null, ib: number | null = null) => ({ id: name, subject_name: name, myp_grade: myp, ib_grade: ib });
const R = (id: string, year: string, type: string, entries: any[], extra: any = {}) => reportSchema.parse({ id, ...base, academic_year_id: year, report_type: type, title: id, entries, verified: true, ...extra });

const years = [Y('g8', '2023-08-10', 'Grade 8'), Y('g9', '2024-08-10', 'Grade 9'), Y('g10', '2025-08-10', 'Grade 10', 'myp', 'active')];
const reports = [
  R('g8-final', 'g8', 'end_of_year', [E('Maths', 7), E('English', 7)]),
  R('g9-i1', 'g9', 'interim1', [E('Maths', 3), E('English', 3)]),
  R('g9-s1', 'g9', 'semester1', [E('Maths', 4), E('English', 4)]),
  R('g9-final', 'g9', 'end_of_year', [E('Mathematics', 6), E('English', 5)], { official_gpa: 3.5 }),
  R('g10-i1', 'g10', 'interim1', [E('Maths', 7), E('English', 6)]),
];
const credits = () => 1;

describe('academic history', () => {
  const rows = historyRows(years, reports, credits, 9);
  it('one report per year: the most final one; interim/semester never double-count', () => {
    expect(rows.map((r) => r.report?.id)).toEqual(['g8-final', 'g9-final', 'g10-i1']);
    expect(rows[1].reports.length).toBe(3);
  });
  it('cumulative GPA starts at the school\'s first counted grade', () => {
    expect(rows[0].cumulative).toBeNull(); // Grade 8 not counted
    expect(rows[1].gpa).not.toBeNull();
    expect(rows[1].cumulative).toBeCloseTo(rows[1].gpa!, 5);
    expect(rows[2].cumulative).toBeCloseTo((rows[1].gpa! * 2 + rows[2].gpa! * 2) / 4, 5);
  });
  it('the printed GPA is kept separate from the computed one', () => {
    expect(rows[1].official_gpa).toBe(3.5);
  });
  it('subjects line up across years despite naming differences', () => {
    const m = subjectAcrossYears(rows);
    const maths = m.find((x) => /^Math/.test(x.name))!;
    expect(maths.cells.map((c) => c?.grade)).toEqual([7, 6, 7]);
    expect(maths.cells[0]?.system).toBe('myp');
  });
  it('MYP and IB grades are not mixed', () => {
    const dp = [...years, Y('dp1', '2026-08-10', 'Grade 11', 'ibdp')];
    const m = subjectAcrossYears(historyRows(dp, [...reports, R('dp1-f', 'dp1', 'end_of_year', [E('Maths', null, 6)])], credits, 9));
    const maths = m.find((x) => /^Math/.test(x.name))!;
    expect(maths.cells[3]).toEqual({ grade: 6, system: 'ib', mined: null, usa: null });
  });
  it('duplicate report of the same type in the same year is detected', () => {
    expect(duplicateReport(reports, 'g9', 'semester1')?.id).toBe('g9-s1');
    expect(duplicateReport(reports, 'g9', 'semester2')).toBeNull();
    expect(duplicateReport(reports, 'g9', 'semester1', 'g9-s1')).toBeNull();
  });
});

import { reportDiff } from '../shared/grading';
describe('report duplicate diff', () => {
  it('lists changed, added and removed subjects', () => {
    const a = reports[1].entries, b = [{ ...a[0], myp_grade: 4 }, { ...a[1] }, { ...a[1], id: 'x', subject_name: 'Art' }];
    expect(reportDiff(a, b)).toEqual(['Maths: 3 → 4', 'Art: missing → 3']);
    expect(reportDiff(a, a)).toEqual([]);
  });
});
