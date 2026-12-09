/**
 * 2.2.0 annual summary: Semester 1 vs Semester 2 per subject. Official report grades are used when both semesters
 * have one; otherwise estimates from the student's own records, labelled as such. An official grade is never compared
 * with an estimate, nothing is averaged into an "official" annual grade, and a missing grade is never treated as 0.
 */
import type { AcademicPeriod, AcademicYear, Assessment, Report, Subject, Criterion } from './schema';
import { CRITERIA } from './schema';
import { predictSubject, SCHOOL_MYP_TABLE, type EvidenceOptions, type MypRow } from './grading';
import { semesterAssessments, yearSemesters, reportSemesterId } from './semesters';
import { entryGrade, usableReport } from './gpa';

export interface SemesterCell {
  official: number | null;
  officialReport: string | null;
  estimate: number | null;
  total: number | null;
  max: number | null;
  /** Criterion levels used by the estimate (null = no evidence, never 0). */
  criteria: Partial<Record<Criterion, number | null>>;
  evidence: number;
}

export interface AnnualRow {
  subject: Pick<Subject, 'id' | 'name' | 'target_grade'>;
  s1: SemesterCell;
  s2: SemesterCell;
  /** S2 − S1 on the same basis; null when either side is missing or the bases differ. */
  change: number | null;
  basis: 'official' | 'estimate' | null;
  criteriaChange: Partial<Record<Criterion, number | null>>;
  /** Criteria that stayed weak in both semesters (≤ 4, or the subject's lowest criterion both times). */
  weaknesses: Criterion[];
  belowTarget: boolean;
}

const finalReport = (reports: Report[], yearId: string, periods: AcademicPeriod[], semId: string | undefined, type: 'semester1' | 'semester2') =>
  semId ? reports.filter((r) => r.academic_year_id === yearId && usableReport(r) && r.report_type === type && reportSemesterId(r, periods) === semId).sort((a, b) => (a.issue_date ?? '').localeCompare(b.issue_date ?? '')).pop() ?? null : null;

export function semesterCell(subject: Pick<Subject, 'id' | 'active_criteria'>, rows: Assessment[], report: Report | null, programme: string, opts: EvidenceOptions, table: MypRow[]): SemesterCell {
  const p = predictSubject(rows, subject, opts, table);
  const e = report?.entries.find((x) => x.subject_id === subject.id) ?? null;
  return {
    official: e ? entryGrade(e, programme) : null,
    officialReport: report && e ? report.id : null,
    estimate: p.conversion.status === 'ok' ? p.conversion.myp : null,
    total: p.conversion.total ?? null,
    max: p.conversion.max ?? null,
    criteria: Object.fromEntries(p.perCriterion.map((c) => [c.criterion, c.value])),
    evidence: rows.filter((a) => a.subject_id === subject.id && a.source === 'assessment').length,
  };
}

export function annualComparison(input: { year: AcademicYear; periods: AcademicPeriod[]; subjects: Subject[]; assessments: Assessment[]; reports: Report[]; opts: EvidenceOptions; table?: MypRow[] }): AnnualRow[] {
  const { year, periods, subjects, assessments, reports, opts } = input;
  const table = input.table ?? SCHOOL_MYP_TABLE;
  const sems = yearSemesters(periods, year.id);
  const [s1, s2] = sems;
  const rows1 = s1 ? semesterAssessments(assessments, year, periods, s1.id) : [];
  const rows2 = s2 ? semesterAssessments(assessments, year, periods, s2.id) : [];
  const r1 = finalReport(reports, year.id, periods, s1?.id, 'semester1');
  const r2 = finalReport(reports, year.id, periods, s2?.id, 'semester2');
  return subjects.filter((s) => s.academic_year_id === year.id && !s.archived).map((subject) => {
    const a = semesterCell(subject, rows1, r1, year.programme, opts, table);
    const b = semesterCell(subject, rows2, r2, year.programme, opts, table);
    let change: number | null = null;
    let basis: AnnualRow['basis'] = null;
    if (a.official !== null && b.official !== null) (change = b.official - a.official), (basis = 'official');
    else if (a.official === null && b.official === null && a.estimate !== null && b.estimate !== null) (change = b.estimate - a.estimate), (basis = 'estimate');
    const criteriaChange: AnnualRow['criteriaChange'] = {};
    const weaknesses: Criterion[] = [];
    const lowest = (c: SemesterCell) => {
      const vals = Object.values(c.criteria).filter((v): v is number => v !== null && v !== undefined);
      return vals.length >= 2 ? Math.min(...vals) : null;
    };
    const lo1 = lowest(a), lo2 = lowest(b);
    for (const c of CRITERIA) {
      const x = a.criteria[c], y = b.criteria[c];
      if (x === undefined && y === undefined) continue;
      criteriaChange[c] = x !== null && x !== undefined && y !== null && y !== undefined ? y - x : null;
      if (x !== null && x !== undefined && y !== null && y !== undefined && ((x <= 4 && y <= 4) || (x === lo1 && y === lo2 && y < 7))) weaknesses.push(c);
    }
    const latest = b.official ?? b.estimate ?? a.official ?? a.estimate;
    return { subject, s1: a, s2: b, change, basis, criteriaChange, weaknesses, belowTarget: !!subject.target_grade && latest !== null && latest < subject.target_grade };
  });
}
