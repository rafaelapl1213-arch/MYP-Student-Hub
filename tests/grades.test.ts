import { describe, it, expect } from 'vitest';
import { gradeFromTotal, assessmentTotal, summariseSubject, pathToTarget, STANDARD_BOUNDARIES, normaliseLevel } from '../shared/grades';
import { assessmentSchema, subjectSchema } from '../shared/schema';

const subj = subjectSchema.parse({ id: 's1', created_at: '', updated_at: '', name: 'Maths' });
const mk = (o: any) => assessmentSchema.parse({ id: Math.random().toString(), created_at: o.date, updated_at: '', subject_id: 's1', title: 't', ...o });

describe('MYP grade boundaries', () => {
  it('maps every total 0–32 to the official boundary table', () => {
    const expected = (t: number) => (t >= 28 ? 7 : t >= 24 ? 6 : t >= 19 ? 5 : t >= 15 ? 4 : t >= 10 ? 3 : t >= 6 ? 2 : t >= 1 ? 1 : 0);
    for (let t = 0; t <= 32; t++) expect(gradeFromTotal(t)).toBe(expected(t));
  });
  it('checks edges explicitly', () => {
    expect([5, 6, 9, 10, 14, 15, 18, 19, 23, 24, 27, 28, 32].map((t) => gradeFromTotal(t))).toEqual([1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7]);
  });
  it('rejects invalid totals', () => {
    expect(() => gradeFromTotal(-1)).toThrow();
    expect(() => gradeFromTotal(10, [1, 2])).toThrow();
  });
  it('supports custom boundaries (Personal Project, 3 criteria)', () => {
    const pp = [1, 4, 7, 10, 13, 16, 19];
    expect(gradeFromTotal(24, pp)).toBe(7);
    expect(gradeFromTotal(12, pp)).toBe(4);
  });
});

describe('assessment totals', () => {
  it('only produces a grade when all criteria are assessed', () => {
    expect(assessmentTotal(mk({ date: '2026-01-01', levels: { A: 6, B: 5, C: null, D: 7 } }), subj)).toMatchObject({ complete: false, missing: ['C'], grade: null });
    expect(assessmentTotal(mk({ date: '2026-01-01', levels: { A: 6, B: 5, C: 6, D: 7 } }), subj)).toMatchObject({ complete: true, total: 24, grade: 6 });
  });
  it('normalises tasks marked out of fewer levels', () => {
    expect(normaliseLevel(6, 6)).toBe(8);
    expect(normaliseLevel(3, 6)).toBe(4);
  });
});

describe('subject summary', () => {
  const list = [
    mk({ date: '2026-01-10', levels: { A: 4, B: 5, C: null, D: null } }),
    mk({ date: '2026-02-10', levels: { A: 6, B: 7, C: 5, D: 6 } }),
    mk({ date: '2026-03-10', source: 'estimate', levels: { A: 8, B: 8, C: 8, D: 8 } }),
    mk({ date: '2026-03-11', source: 'hypothetical', levels: { A: 1, B: 1, C: 1, D: 1 } }),
    mk({ date: '2026-04-01', source: 'teacher_confirmed', levels: { A: 7, B: 6, C: 6, D: 6 } }),
  ];
  it('keeps recorded, estimate and teacher-confirmed data separate and ignores hypotheticals', () => {
    const s = summariseSubject(list, subj, 'latest');
    expect(s.indicative).toEqual({ A: 6, B: 7, C: 5, D: 6 });
    expect(s.indicativeTotal).toBe(24);
    expect(s.indicativeGrade).toBe(6);
    expect(s.estimateTotal).toBe(32);
    expect(s.teacherTotal).toBe(25);
    expect(s.teacherGrade).toBe(6);
    expect(s.criteria[0].count).toBe(2);
    expect(s.explanation.join(' ')).toMatch(/not an official IB grade/);
  });
  it('mean method rounds the per-criterion mean', () => {
    const s = summariseSubject(list, subj, 'mean');
    expect(s.indicative.A).toBe(5); // (4+6)/2
    expect(s.indicative.B).toBe(6); // 6
  });
  it('reports missing criteria instead of inventing a grade', () => {
    const s = summariseSubject([list[0]], subj);
    expect(s.indicativeGrade).toBeNull();
    expect(s.explanation[0]).toMatch(/C, D/);
  });
});

describe('improvement simulator', () => {
  it('computes the gap and raises the weakest criteria first', () => {
    const r = pathToTarget({ A: 6, B: 4, C: 5, D: 5 }, ['A', 'B', 'C', 'D'], 6, STANDARD_BOUNDARIES);
    expect(r.current).toBe(20);
    expect(r.gap).toBe(4);
    expect(r.achievable).toBe(true);
    expect(Object.values(r.plan).reduce((a, b) => a + b, 0)).toBe(24);
    expect(r.plan.B).toBeGreaterThanOrEqual(5);
  });
  it('flags unattainable targets', () => {
    expect(pathToTarget({ A: 8, B: 8, C: 8, D: 8 }, ['A', 'B', 'C', 'D'], 7).gap).toBe(0);
  });
});
