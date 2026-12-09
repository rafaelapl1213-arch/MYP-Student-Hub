import { describe, it, expect } from 'vitest';
import { assessmentSchema, gradeCheckSchema } from '../shared/schema';
import { convertLevels, convertTotal, predictSubject, ibFromMinedAverage, SCHOOL_MYP_TABLE } from '../shared/grading';
import { oneBelowBoundary, verifySubject, verifyState, boundaryMessage, verificationApplies } from '../shared/verify';

let n = 0;
const mk = (levels: any, o: any = {}) => assessmentSchema.parse({ id: `a${++n}`, created_at: `2026-0${(n % 9) + 1}-01T00:00:00Z`, updated_at: '', subject_id: 's', title: `t${n}`, date: `2026-0${(n % 9) + 1}-01`, classification: 'summative', levels, ...o });
const subj = { id: 's', active_criteria: ['A', 'B', 'C', 'D'] as any };
const mean = { method: 'mean' as const, includeUnclassified: false, includeFormativeSupport: false };

describe('decimal criterion averages', () => {
  it('whole-number averages raise nothing', () => {
    expect(verifySubject([mk({ A: 6, B: 6, C: 7, D: 7 }), mk({ A: 6, B: 6, C: 7, D: 7 })], subj, mean)).toBeNull();
  });
  it.each([
    [[5, 5, 5, 6], 5.25, 5, 6],
    [[5, 6], 5.5, 5, 6],
    [[5, 6, 6, 6], 5.75, 5, 6],
    [[6, 7], 6.5, 6, 7],
    [[7, 8, 8, 8], 7.75, 7, 8],
    [[6, 7, 7, 7], 6.75, 6, 7],
  ])('%j → %d: conservative %d, higher %d (never rounded to nearest)', (bs, avg, lo, hi) => {
    const v = verifySubject(bs.map((b) => mk({ A: 4, B: b, C: null, D: null })), { id: 's', active_criteria: ['A', 'B'] as any }, mean)!;
    expect(v.decimals).toEqual([{ criterion: 'B', average: avg, conservative: lo, higher: hi, count: bs.length }]);
    // The estimate itself uses the conservative level (planning scenario), not nearest rounding.
    expect(predictSubject(bs.map((b) => mk({ A: 4, B: b, C: null, D: null })), { id: 's', active_criteria: ['A', 'B'] as any }, mean).perCriterion[1].value).toBe(lo);
  });
  it('gives the grade under the conservative and higher scenarios', () => {
    // A 6.75 → 6 or 7; others whole. Conservative total 6+7+7+7 = 27 (MYP 6); higher 28 (MYP 7).
    const v = verifySubject([mk({ A: 6, B: 7, C: 7, D: 7 }), mk({ A: 7, B: 7, C: 7, D: 7 }), mk({ A: 7, B: 7, C: 7, D: 7 }), mk({ A: 7, B: 7, C: 7, D: 7 })].map((a, i) => (i === 0 ? a : a)), subj, mean);
    expect(v).toBeTruthy();
    expect(v!.decimals.map((d) => d.criterion)).toEqual(['A']);
    expect(v!.conservative!.myp).toBe(6);
    expect(v!.higher!.myp).toBe(7);
    expect(v!.estimate.total).toBe(27);
  });
  it('formative and hypothetical results are not averaged in', () => {
    const v = verifySubject([mk({ A: 6, B: 6, C: 6, D: 6 }), mk({ A: 7, B: 7, C: 7, D: 7 }, { classification: 'formative' }), mk({ A: 8, B: 8, C: 8, D: 8 }, { source: 'hypothetical' })], subj, mean);
    expect(v).toBeNull();
  });
});

describe('one point below the next MYP grade boundary (school table)', () => {
  it.each([[5, 1, 6, 2], [9, 2, 10, 3], [14, 3, 15, 4], [18, 4, 19, 5], [23, 5, 24, 6], [27, 6, 28, 7]])('4 criteria: %d (grade %d) → %d is grade %d', (t, g, next, ng) => {
    expect(oneBelowBoundary(convertTotal(t, 4))).toMatchObject({ total: t, grade: g, nextMin: next, nextGrade: ng, needed: 1 });
  });
  it('is not raised on a boundary, more than one point below, at grade 7, or for a total of 0', () => {
    for (const t of [6, 10, 15, 19, 24, 28, 32, 26, 22, 0]) expect(oneBelowBoundary(convertTotal(t, 4)), String(t)).toBeNull();
  });
  it('exactly the six school-table totals trigger for four criteria', () => {
    expect(Array.from({ length: 33 }, (_, t) => t).filter((t) => oneBelowBoundary(convertTotal(t, 4)))).toEqual([5, 9, 14, 18, 23, 27]);
  });
  it('uses the 3- and 2-criteria columns of the same table', () => {
    // From SCHOOL_MYP_TABLE: 3 criteria next minima 4,7,10,13,16,19 → flagged 3,6,9,12,15,18; 2 criteria → 2,4,6,8,11,14.
    expect(Array.from({ length: 25 }, (_, t) => t).filter((t) => oneBelowBoundary(convertTotal(t, 3)))).toEqual([3, 6, 9, 12, 15, 18]);
    expect(Array.from({ length: 17 }, (_, t) => t).filter((t) => oneBelowBoundary(convertTotal(t, 2)))).toEqual([2, 4, 6, 8, 11, 14]);
  });
  it('single-criterion results are not flagged (every level is its own grade)', () => {
    for (let t = 1; t <= 8; t++) expect(oneBelowBoundary(convertTotal(t, 1))).toBeNull();
  });
  it('follows an edited conversion table instead of hard-coded numbers', () => {
    const t = SCHOOL_MYP_TABLE.map((r) => ({ ...r, ranges: r.ranges.map((x) => [...x]) as any }));
    t.find((r) => r.myp === 7)!.ranges[0] = [29, 32];
    t.find((r) => r.myp === 6)!.ranges[0] = [24, 28];
    expect(oneBelowBoundary(convertTotal(27, 4, t), t)).toBeNull();
    expect(oneBelowBoundary(convertTotal(28, 4, t), t)).toMatchObject({ nextGrade: 7, nextMin: 29 });
  });
  it('Advanced Physics 27/32 → MYP 6, one point below Grade 7, with a careful message', () => {
    const v = verifySubject([mk({ A: 7, B: 7, C: 7, D: 6 })], subj, mean)!;
    expect(v.boundary).toMatchObject({ total: 27, max: 32, grade: 6, nextGrade: 7, nextMin: 28 });
    const m = boundaryMessage(v.boundary!);
    expect(m).toMatch(/one criterion point below a Grade 7/);
    expect(m).not.toMatch(/entitled|owed|should be awarded/i);
  });
  it('missing criteria are not treated as zero and one criterion alone is not enough evidence', () => {
    // A, B, C assessed: 3-criteria column, 18/24 → MYP 6; not one below (next minimum 19 → 18 IS one below).
    const three = verifySubject([mk({ A: 6, B: 6, C: 6, D: null })], subj, mean)!;
    expect(three.boundary).toMatchObject({ total: 18, max: 24, criteriaCount: 3, nextGrade: 7 });
    expect(verifySubject([mk({ A: 7, B: null, C: null, D: null })], subj, mean)).toBeNull();
    expect(convertLevels({ A: 7, B: null, C: null, D: null }).total).toBe(7);
  });
});

describe('teacher follow-up', () => {
  const v = verifySubject([mk({ A: 7, B: 7, C: 7, D: 6 })], subj, mean)!;
  const check = (o: any) => gradeCheckSchema.parse({ id: 'g', created_at: '', updated_at: '', subject_id: 's', ...o });
  it('records confirmation without touching the evidence', () => {
    const c = check({ status: 'confirmed', fingerprint: v.fingerprint, confirmed_grade: 7, confirmed_on: '2026-12-01', teacher: 'Mr Ortiz', snapshot: { total: 27, grade: 6 } });
    expect(verifyState(v, c)).toBe('confirmed');
    expect(verifyState(v, null)).toBe('recommended');
    expect(verifyState(v, check({ status: 'discussed', fingerprint: v.fingerprint }))).toBe('discussed');
    expect(c.snapshot).toEqual({ total: 27, grade: 6 });
  });
  it('new evidence marks an earlier confirmation as possibly outdated and brings back a dismissed alert', () => {
    const v2 = verifySubject([mk({ A: 7, B: 7, C: 7, D: 6 }), mk({ A: 7, B: 7, C: 7, D: 6 })], subj, mean)!;
    expect(v2.fingerprint).not.toBe(v.fingerprint);
    expect(verifyState(v2, check({ status: 'confirmed', fingerprint: v.fingerprint, confirmed_grade: 7 }))).toBe('outdated');
    expect(verifyState(v2, check({ status: 'dismissed', fingerprint: v.fingerprint }))).toBe('recommended');
    expect(verifyState(v, check({ status: 'dismissed', fingerprint: v.fingerprint }))).toBe('dismissed');
  });
});

describe('other grading systems are not flagged', () => {
  it('applies only to MYP years; IBDP half-points and MINED decimals are legitimate values', () => {
    expect(verificationApplies('myp')).toBe(true);
    expect(verificationApplies('ibdp')).toBe(false);
    expect(verificationApplies('other')).toBe(false);
    for (const m of ['8.75', '9.25', '9.5']) expect(ibFromMinedAverage(m).status, m).toBe('ok');
    // A MINED value such as 9.0 is a conversion result, never criterion evidence, so it cannot raise a decimal alert.
    expect(convertLevels({ A: 6, B: 6, C: 6, D: 6 })).toMatchObject({ mined: 9, myp: 6 });
  });
});
