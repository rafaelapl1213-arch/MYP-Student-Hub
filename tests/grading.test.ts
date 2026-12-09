import { describe, it, expect } from 'vitest';
import { SCHOOL_MYP_TABLE, convertTotal, convertLevels, validateTable, ibFromMinedAverage, toHundredths, SCHOOL_IB_TABLE, isOfficialIbGrade, predictSubject, weightedGpa, gpaReports, cumulativeGpa, compareReport, compareReports, entryGpa, formatConversion } from '../shared/grading';
import { assessmentSchema, subjectSchema, reportSchema, academicYearSchema, academicPeriodSchema } from '../shared/schema';

// Expected values typed straight from the school's conversion document (independent of the implementation table).
const DOC: Record<number, { mined: number; usa: string; gpa: number; c4: [number, number]; c3: [number, number]; c2: [number, number]; c1: [number, number] }> = {
  7: { mined: 10, usa: 'A', gpa: 4, c4: [28, 32], c3: [19, 24], c2: [15, 16], c1: [8, 8] },
  6: { mined: 9, usa: 'A', gpa: 4, c4: [24, 27], c3: [16, 18], c2: [12, 14], c1: [7, 7] },
  5: { mined: 8, usa: 'A', gpa: 4, c4: [19, 23], c3: [13, 15], c2: [9, 11], c1: [6, 6] },
  4: { mined: 7, usa: 'B', gpa: 3, c4: [15, 18], c3: [10, 12], c2: [7, 8], c1: [5, 5] },
  3: { mined: 6, usa: 'C', gpa: 2, c4: [10, 14], c3: [7, 9], c2: [5, 6], c1: [4, 4] },
  2: { mined: 5, usa: 'D', gpa: 1, c4: [6, 9], c3: [4, 6], c2: [3, 4], c1: [3, 3] },
  1: { mined: 4, usa: 'F', gpa: 0, c4: [1, 5], c3: [1, 3], c2: [1, 2], c1: [1, 2] },
};
const expectedFor = (total: number, count: number) => {
  const key = ({ 4: 'c4', 3: 'c3', 2: 'c2', 1: 'c1' } as const)[count as 1];
  for (const [g, r] of Object.entries(DOC)) if (total >= r[key][0] && total <= r[key][1]) return { myp: +g, ...r };
  return null;
};

describe('school MYP conversion — every valid integer total', () => {
  for (const count of [1, 2, 3, 4]) {
    it(`${count} criteri${count === 1 ? 'on' : 'a'} (totals 1–${count * 8})`, () => {
      for (let total = 1; total <= count * 8; total++) {
        const c = convertTotal(total, count);
        const e = expectedFor(total, count)!;
        expect(e, `doc covers ${total}`).not.toBeNull();
        expect(c.status).toBe('ok');
        expect([c.myp, c.mined, c.usa, c.gpa], `${total}/${count * 8}`).toEqual([e.myp, e.mined, e.usa, e.gpa]);
      }
    });
  }
  it('exact boundaries', () => {
    expect([27, 28].map((t) => convertTotal(t, 4).myp)).toEqual([6, 7]);
    expect([18, 19].map((t) => convertTotal(t, 3).myp)).toEqual([6, 7]);
    expect([14, 15].map((t) => convertTotal(t, 2).myp)).toEqual([6, 7]);
    expect([2, 3, 4, 5, 6, 7, 8].map((t) => convertTotal(t, 1).myp)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it('the worked example from the brief: A 7 + B 6 = 13/16 → MYP 6, MINED 9.0, A, GPA 4', () => {
    const c = convertLevels({ A: 7, B: 6, C: null, D: null });
    expect(c).toMatchObject({ status: 'ok', total: 13, max: 16, myp: 6, mined: 9, usa: 'A', gpa: 4, assessed: ['A', 'B'] });
  });
  it('does not normalise to /32: 6/8 on one criterion is MYP 5, not 24/32 → 6', () => {
    expect(convertLevels({ A: 6 }).myp).toBe(5);
    expect(convertTotal(24, 4).myp).toBe(6);
  });
  it('zero, missing and invalid values', () => {
    expect(convertTotal(0, 4)).toMatchObject({ status: 'zero_undefined', myp: null, gpa: null });
    expect(convertLevels({ A: 0, B: 0 })).toMatchObject({ status: 'zero_undefined', total: 0, assessed: ['A', 'B'] });
    expect(convertLevels({ A: 0, B: 3 })).toMatchObject({ status: 'ok', myp: 2, total: 3 }); // real zero counts as assessed
    expect(convertLevels({ A: null, B: null, C: null, D: null }).status).toBe('missing');
    expect(convertLevels({}).status).toBe('missing');
    expect(convertLevels({ A: 9 }).status).toBe('invalid');
    expect(convertLevels({ A: 2.5 }).status).toBe('invalid');
    expect(convertTotal(17, 2).status).toBe('invalid');
    expect(convertTotal(5, 0).status).toBe('invalid');
    expect(convertTotal(-1, 1).status).toBe('invalid');
  });
  it('the built-in table is complete and non-overlapping; edits are validated', () => {
    expect(validateTable(SCHOOL_MYP_TABLE)).toEqual([]);
    const broken = JSON.parse(JSON.stringify(SCHOOL_MYP_TABLE));
    broken[0].ranges[0] = [27, 32];
    expect(validateTable(broken).join()).toMatch(/total 27 is in more than one range/);
    const custom = JSON.parse(JSON.stringify(SCHOOL_MYP_TABLE));
    custom[0].ranges[0] = [29, 32];
    custom[1].ranges[0] = [24, 28];
    expect(validateTable(custom)).toEqual([]);
    expect(convertTotal(28, 4, custom).myp).toBe(6);
  });
  it('display formats', () => {
    const c = convertLevels({ A: 7, B: 6 });
    expect(['myp', 'mined', 'usa', 'gpa', 'raw'].map((d) => formatConversion(c, d as any))).toEqual(['6', '9.0', 'A', '4.0', '13/16']);
    expect(formatConversion(convertTotal(0, 2), 'myp')).toBe('0 — rule needed');
  });
});

describe('school IBDP conversion', () => {
  const DOC_IB: [number, number, string, string, string, number][] = [
    [7, 10.0, '10.00', '10.00', 'A', 4], [6.5, 9.5, '9.50', '9.99', 'A', 4], [6, 9.0, '9.00', '9.49', 'A', 4], [5.5, 8.5, '8.50', '8.99', 'A', 4],
    [5, 8.0, '8.00', '8.49', 'B', 3], [4.5, 7.5, '7.50', '7.99', 'B', 3], [4, 7.0, '7.00', '7.49', 'C', 2], [3.5, 6.5, '6.50', '6.99', 'C', 2],
    [3, 6.0, '6.00', '6.49', 'D', 1], [2.5, 5.5, '5.50', '5.99', 'D', 1], [2, 5.0, '5.00', '5.49', 'F', 0], [1.5, 4.5, '4.50', '4.99', 'F', 0], [1, 4.0, '4.00', '4.49', 'F', 0],
  ];
  it('every row, both range ends', () => {
    expect(SCHOOL_IB_TABLE).toHaveLength(13);
    for (const [ib, mined, lo, hi, usa, gpa] of DOC_IB) {
      for (const v of [lo, hi]) expect(ibFromMinedAverage(v)).toMatchObject({ status: 'ok', ib, mined, usa, gpa });
    }
  });
  it('every hundredth from 4.00 to 10.00 maps to exactly one row', () => {
    for (let h = 400; h <= 1000; h++) {
      const r = ibFromMinedAverage((h / 100).toFixed(2));
      expect(r.status).toBe('ok');
    }
  });
  it('decimal-safe: no rounding across boundaries', () => {
    expect(toHundredths('9.499')).toBe(949);
    expect((ibFromMinedAverage('9.499') as any).ib).toBe(6);
    expect((ibFromMinedAverage(9.4999) as any).ib).toBe(6);
    expect((ibFromMinedAverage('9,5') as any).ib).toBe(6.5);
    expect((ibFromMinedAverage(0.1 + 0.2 + 7.2) as any).ib).toBe(4.5); // 7.5 with float error
  });
  it('undefined and invalid averages', () => {
    expect(ibFromMinedAverage('3.99').status).toBe('undefined');
    expect(ibFromMinedAverage('10.01').status).toBe('invalid');
    expect(ibFromMinedAverage('abc').status).toBe('invalid');
  });
  it('half points are not official IB subject grades', () => {
    expect(isOfficialIbGrade(6)).toBe(true);
    expect(isOfficialIbGrade(6.5)).toBe(false);
    expect(isOfficialIbGrade(0)).toBe(false);
  });
});

const base = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
const subj = subjectSchema.parse({ id: 'phy', ...base, name: 'Physics' });
const A = (o: any) => assessmentSchema.parse({ id: Math.random().toString(36), ...base, subject_id: 'phy', title: 't', ...o });
const opts = { method: 'latest' as const, includeUnclassified: true, includeFormativeSupport: false };

describe('subject prediction from evidence', () => {
  const list = [
    A({ date: '2026-09-01', classification: 'summative', levels: { A: 5, B: 5, C: null, D: null } }),
    A({ date: '2026-10-01', classification: 'summative', levels: { A: 7, B: null, C: 6, D: null } }),
    A({ date: '2026-10-05', classification: 'formative', levels: { A: 2, B: 2, C: 2, D: 8 } }),
    A({ date: '2026-10-06', classification: 'learning', levels: { A: 1, B: 1, C: 1, D: 1 } }),
    A({ date: '2026-10-07', source: 'hypothetical', classification: 'summative', levels: { A: 8, B: 8, C: 8, D: 8 } }),
    A({ date: '2026-10-08', source: 'estimate', classification: 'summative', levels: { A: 8, B: 8, C: 8, D: 8 } }),
  ];
  it('excludes formative, learning, hypothetical and estimates by default; uses the column for the assessed criteria count', () => {
    const p = predictSubject(list, subj, opts);
    expect(p.perCriterion.map((x) => x.value)).toEqual([7, 5, 6, null]);
    expect(p.conversion).toMatchObject({ total: 18, max: 24, myp: 6 }); // 3-criteria column: 16–18 → 6
    expect(p.notes.join(' ')).toMatch(/3 of 4 criteria/);
    expect(p.notes.join(' ')).toMatch(/Formative results are shown separately/);
    expect(p.counts).toEqual({ summative: 2, formative: 1, unclassified: 0, learning: 1 });
  });
  it('formative supporting evidence only fills gaps, and only when enabled', () => {
    const l2 = [...list, A({ date: '2026-10-09', classification: 'formative', supporting_evidence: true, levels: { A: null, B: null, C: null, D: 6 } })];
    expect(predictSubject(l2, subj, opts).perCriterion[3].value).toBeNull();
    const p = predictSubject(l2, subj, { ...opts, includeFormativeSupport: true });
    expect(p.perCriterion[3]).toMatchObject({ value: 6, source: 'formative_support' });
    expect(p.perCriterion[0]).toMatchObject({ value: 7, source: 'summative' }); // never replaces summative
    expect(p.notes.join(' ')).toMatch(/supporting evidence/);
  });
  it('methods and unclassified handling', () => {
    expect(predictSubject(list, subj, { ...opts, method: 'mean' }).perCriterion[0].value).toBe(6);
    expect(predictSubject(list, subj, { ...opts, method: 'best' }).perCriterion[0].value).toBe(7);
    const un = [A({ date: '2026-09-01', classification: 'unclassified', levels: { A: 4, B: 4, C: 4, D: 4 } })];
    expect(predictSubject(un, subj, opts).conversion.myp).toBe(4);
    expect(predictSubject(un, subj, { ...opts, includeUnclassified: false }).conversion.status).toBe('missing');
  });
  it('period filter', () => {
    const l = [A({ date: '2026-09-01', classification: 'summative', period_id: 'i1', levels: { A: 3, B: null, C: null, D: null } }), A({ date: '2026-12-01', classification: 'summative', period_id: 's2', levels: { A: 8, B: null, C: null, D: null } })];
    expect(predictSubject(l, subj, { ...opts, periodIds: new Set(['i1']) }).conversion.myp).toBe(2);
  });
});

describe('GPA', () => {
  const y9 = academicYearSchema.parse({ id: 'y9', ...base, name: '2024–25', start_date: '2024-08-01', end_date: '2025-06-30', grade_level: 'Grade 9' });
  const y8 = academicYearSchema.parse({ id: 'y8', ...base, name: '2023–24', start_date: '2023-08-01', end_date: '2024-06-30', grade_level: 'Grade 8' });
  const y10 = academicYearSchema.parse({ id: 'y10', ...base, name: '2025–26', start_date: '2025-08-01', end_date: '2026-06-30', grade_level: 'Grade 10' });
  const R = (o: any) => reportSchema.parse({ id: Math.random().toString(36), ...base, title: 'r', verified: true, ...o });
  const e = (name: string, myp: number | null) => ({ id: name, subject_name: name, subject_id: name, myp_grade: myp });
  it('weighted mean, excludes missing (not zero)', () => {
    expect(weightedGpa([{ subject_id: 'a', subject_name: 'a', gpa: 4, credits: 1 }, { subject_id: 'b', subject_name: 'b', gpa: 3, credits: 1 }, { subject_id: 'c', subject_name: 'c', gpa: null, credits: 1 }])).toEqual({ gpa: 3.5, credits: 2, excluded: ['c'] });
    expect(weightedGpa([{ subject_id: 'a', subject_name: 'a', gpa: 4, credits: 2 }, { subject_id: 'b', subject_name: 'b', gpa: 1, credits: 1 }]).gpa).toBe(3);
    expect(weightedGpa([]).gpa).toBeNull();
  });
  it('report entries convert via the school table', () => {
    expect(entryGpa(reportSchema.parse({ id: 'x', ...base, title: 'x' }).entries[0] ?? ({ myp_grade: 4, gpa: null, ib_grade: null, mined: null } as any), 'myp')).toBe(3);
    expect(entryGpa({ myp_grade: null, gpa: null, ib_grade: 5.5, mined: null } as any, 'ibdp')).toBe(4);
    expect(entryGpa({ myp_grade: null, gpa: null, ib_grade: null, mined: 7.49 } as any, 'ibdp')).toBe(2);
    expect(entryGpa({ myp_grade: 0, gpa: null } as any, 'myp')).toBeNull();
  });
  it('cumulative GPA starts at Grade 9 and never double-counts overlapping reports', () => {
    const reports = [
      R({ academic_year_id: 'y8', report_type: 'end_of_year', entries: [e('Maths', 1)] }),
      R({ academic_year_id: 'y9', report_type: 'interim1', entries: [e('Maths', 3)] }),
      R({ academic_year_id: 'y9', report_type: 'semester1', entries: [e('Maths', 4)] }),
      R({ academic_year_id: 'y9', report_type: 'semester2', entries: [e('Maths', 7), e('Physics', 4)] }),
      R({ academic_year_id: 'y10', report_type: 'interim1', entries: [e('Maths', 6)] }),
      R({ academic_year_id: 'y10', report_type: 'semester1', entries: [e('Maths', 5)], verified: false }),
    ];
    const used = gpaReports(reports, [y8, y9, y10]);
    expect(used.map((r) => r.report_type).sort()).toEqual(['interim1', 'semester2']);
    const c = cumulativeGpa(reports, [y8, y9, y10], () => 1);
    expect(c.gpa).toBe(Math.round(((4 + 3 + 4) / 3) * 100) / 100); // MYP 7→4, 4→3 (y9 S2) + MYP 6→4 (y10 interim)
  });
  it('explicit selection still keeps one report per year', () => {
    const reports = [R({ academic_year_id: 'y9', report_type: 'interim1', counts_for_gpa: true, entries: [e('M', 3)] }), R({ academic_year_id: 'y9', report_type: 'semester1', counts_for_gpa: true, entries: [e('M', 7)] })];
    expect(gpaReports(reports, [y9]).map((r) => r.report_type)).toEqual(['semester1']);
  });
});

describe('report analysis', () => {
  const sChem = subjectSchema.parse({ id: 'chem', ...base, name: 'Chemistry' });
  const sem1 = academicPeriodSchema.parse({ id: 's1', ...base, academic_year_id: 'y', name: 'Semester 1', kind: 'semester', start_date: '2026-08-01', end_date: '2027-01-15' });
  const int1 = academicPeriodSchema.parse({ id: 'i1', ...base, academic_year_id: 'y', name: 'Interim 1', kind: 'interim', start_date: '2026-08-01', end_date: '2026-10-31', parent_id: 's1' });
  const ev = [
    A({ subject_id: 'phy', date: '2026-09-10', classification: 'summative', period_id: 'i1', levels: { A: 6, B: 6, C: 6, D: 6 } }),
    A({ subject_id: 'chem', date: '2026-11-10', classification: 'summative', period_id: 's1', levels: { A: 5, B: 5, C: 5, D: 5 } }),
  ];
  const report = reportSchema.parse({ id: 'r', ...base, title: 'S1', report_type: 'semester1', period_id: 's1', entries: [
    { id: '1', subject_name: 'Physics', subject_id: 'phy', myp_grade: 6 },
    { id: '2', subject_name: 'Chemistry', subject_id: 'chem', myp_grade: 6 },
    { id: '3', subject_name: 'History', subject_id: null, myp_grade: 5 },
  ] });
  it('compares official grades with recorded evidence, including nested interim evidence', () => {
    const c = compareReport(report, ev, [subj, sChem], [sem1, int1], opts);
    expect(c[0]).toMatchObject({ subject_name: 'Physics', official: 6, estimated: 6, difference: 0, status: 'consistent', official_mined: 9, official_usa: 'A', official_gpa: 4 });
    expect(c[1]).toMatchObject({ estimated: 5, difference: 1, status: 'higher_than_recorded' });
    expect(c[1].possibleFactors).toContain('Teacher professional (best-fit) judgement');
    expect(c[2]).toMatchObject({ status: 'no_evidence', estimated: null });
  });
  it('report-to-report comparison', () => {
    const i1 = reportSchema.parse({ id: 'a', ...base, title: 'I1', entries: [{ id: '1', subject_name: 'Physics', subject_id: 'phy', myp_grade: 5 }] });
    expect(compareReports(i1, report)[0]).toMatchObject({ a: 5, b: 6, change: 1 });
  });
});
