/**
 * 2.2.0 GPA overview from official reports. Report kinds are kept apart:
 *  - interim reports are progress checkpoints inside a semester (never counted as extra semesters),
 *  - semester reports are the official semester results,
 *  - end-of-year reports / transcripts are official annual results,
 *  - examination reports are separate documents and never count toward GPA (their results can become semester
 *    evidence through a linked assessment — counted once, there).
 * Nothing here invents a value: a metric that cannot be computed from the reports is null.
 */
import type { AcademicYear, Report, ReportEntry } from './schema';
import { entryGpa, reportGpa, SCHOOL_MYP_TABLE, type MypRow } from './grading';

export type ReportCategory = 'interim' | 'semester' | 'annual' | 'exam' | 'other';
export const REPORT_CATEGORY: Record<Report['report_type'], ReportCategory> = { interim1: 'interim', interim2: 'interim', semester1: 'semester', semester2: 'semester', end_of_year: 'annual', transcript: 'annual', exam: 'exam', custom: 'other' };
export const CATEGORY_LABEL: Record<ReportCategory, string> = { interim: 'Interim progress report', semester: 'Official semester report', annual: 'Official annual report', exam: 'Examination report', other: 'Other report' };
const ORDER: Record<Report['report_type'], number> = { interim1: 1, semester1: 2, interim2: 3, semester2: 4, exam: 4.5, end_of_year: 5, transcript: 6, custom: 7 };
const SHORT: Record<Report['report_type'], string> = { interim1: 'Interim 1', semester1: 'Semester 1', interim2: 'Interim 2', semester2: 'Semester 2', end_of_year: 'Annual', transcript: 'Transcript', exam: 'Exams', custom: 'Report' };

/** Hundredths as integers so 3.6 vs 3.5999999 never decides an award. */
export const hundredths = (v: number) => Math.round(v * 100 + (v >= 0 ? 1e-7 : -1e-7));
export const atLeast = (v: number | null | undefined, threshold: number) => v !== null && v !== undefined && hundredths(v) >= hundredths(threshold);
export const round2 = (v: number) => hundredths(v) / 100;

/** A report that may be used for GPA, averages and achievements: verified, not marked as imported in error. */
export const usableReport = (r: Pick<Report, 'verified' | 'invalid'>) => r.verified && !r.invalid;

/** The subject grade (1–7) of an entry: MYP grade, or IB grade for Diploma subjects. Missing stays missing. */
export function entryGrade(e: Pick<ReportEntry, 'myp_grade' | 'ib_grade'>, programme: string): number | null {
  if (programme === 'ibdp') return e.ib_grade ?? (e.myp_grade && e.myp_grade >= 1 ? e.myp_grade : null);
  return e.myp_grade && e.myp_grade >= 1 ? e.myp_grade : e.ib_grade ?? null;
}

/** Mean subject grade out of 7 over graded entries; `complete` = every listed subject has a grade. */
export function subjectAverage(entries: Pick<ReportEntry, 'myp_grade' | 'ib_grade'>[], programme: string) {
  const grades = entries.map((e) => entryGrade(e, programme));
  const got = grades.filter((g): g is number => g !== null);
  return { average: got.length ? got.reduce((s, g) => s + g, 0) / got.length : null, graded: got.length, missing: grades.length - got.length, complete: got.length > 0 && got.length === grades.length, all7: got.length > 0 && got.length === grades.length && got.every((g) => g === 7) };
}

export interface ReportPoint {
  report: Report;
  year: AcademicYear | null;
  category: ReportCategory;
  /** e.g. "Grade 9 Semester 1". */
  label: string;
  /** GPA from the report's grades via the school table (null when no subject converts). */
  gpa: number | null;
  /** GPA printed on the report, kept separate from the calculated one. */
  printedGpa: number | null;
  average: number | null;
  complete: boolean;
  all7: boolean;
  /** Change since the previous comparable point (null for the first). */
  deltaGpa: number | null;
  deltaAverage: number | null;
  /** 2.2.1: average EFFORT grade on the 1–4 scale (separate from GPA and from the academic average). */
  effort: number | null;
  /** Effort values were entered but are not on the 1–4 scale, so no effort award can be judged from them. */
  effortOffScale: boolean;
}

/**
 * Average effort grade of a report: the mean of the subjects' effort grades (1–4; 4 = highest). Blank or 0 entries are
 * ignored. If any effort value is above 4 the report uses another scale and the average is not used for awards.
 * This is NOT the GPA and NOT the academic average.
 */
export function averageEffort(entries: { effort: number | null }[]): { effort: number | null; offScale: boolean } {
  const v = entries.map((e) => e.effort).filter((x): x is number => typeof x === 'number' && x > 0);
  if (!v.length) return { effort: null, offScale: false };
  if (v.some((x) => x > 4)) return { effort: null, offScale: true };
  return { effort: Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100, offScale: false };
}

/** All usable reports in chronological order (year, then reporting order). */
export function reportPoints(reports: Report[], years: AcademicYear[], credits: (subjectId: string | null) => number, table: MypRow[] = SCHOOL_MYP_TABLE): ReportPoint[] {
  const yearOf = (r: Report) => years.find((y) => y.id === r.academic_year_id) ?? null;
  const sorted = reports.filter(usableReport).sort((a, b) => {
    const ya = yearOf(a)?.start_date ?? a.issue_date ?? '';
    const yb = yearOf(b)?.start_date ?? b.issue_date ?? '';
    return ya.localeCompare(yb) || ORDER[a.report_type] - ORDER[b.report_type] || (a.issue_date ?? '').localeCompare(b.issue_date ?? '');
  });
  const out: ReportPoint[] = [];
  for (const r of sorted) {
    const y = yearOf(r);
    const prog = y?.programme ?? 'myp';
    const avg = subjectAverage(r.entries, prog);
    const category = REPORT_CATEGORY[r.report_type];
    const gpa = category === 'exam' ? null : reportGpa(r, prog, credits, table).gpa;
    const prev = [...out].reverse().find((p) => p.category !== 'exam' && p.category !== 'other' && category !== 'exam' && category !== 'other');
    const eff = averageEffort(r.entries);
    out.push({
      report: r, year: y, category,
      label: `${y?.grade_level || y?.name || ''} ${r.report_type === 'custom' ? r.title : SHORT[r.report_type]}`.trim(),
      gpa, printedGpa: r.official_gpa, average: avg.average, complete: avg.complete, all7: avg.all7,
      deltaGpa: prev && prev.gpa !== null && gpa !== null ? round2(gpa - prev.gpa) : null,
      deltaAverage: prev && prev.average !== null && avg.average !== null ? round2(avg.average - prev.average) : null,
      effort: eff.effort, effortOffScale: eff.offScale,
    });
  }
  return out;
}

/** Points used for the progression graph and comparisons: interim, semester and annual reports (not exams). */
export const progressionPoints = (pts: ReportPoint[]) => pts.filter((p) => p.category === 'interim' || p.category === 'semester' || p.category === 'annual');

/** Latest official report (interim, semester or annual) — the most recent snapshot of official grades. */
export const latestOfficial = (pts: ReportPoint[]) => [...progressionPoints(pts)].pop() ?? null;

/**
 * Average report GPA (descriptive): one value per semester — the semester report; a year with only an annual report
 * contributes its annual GPA once. Interims and exam reports are not added (they would double-count).
 */
export function averageReportGpa(pts: ReportPoint[]) {
  const used: ReportPoint[] = [];
  const byYear = new Map<string, ReportPoint[]>();
  for (const p of pts) if (p.gpa !== null) byYear.set(p.report.academic_year_id ?? p.report.id, [...(byYear.get(p.report.academic_year_id ?? p.report.id) ?? []), p]);
  for (const list of byYear.values()) {
    const sem = list.filter((p) => p.category === 'semester');
    if (sem.length) used.push(...sem);
    else {
      const annual = list.filter((p) => p.category === 'annual').pop();
      if (annual) used.push(annual);
    }
  }
  return { gpa: used.length ? round2(used.reduce((s, p) => s + p.gpa!, 0) / used.length) : null, used };
}

export interface AnnualGpa { value: number | null; kind: 'official' | 'estimated' | null; basis: string }

/**
 * Annual GPA of one year. Official when an end-of-year report (or transcript) exists. Otherwise, with the
 * 'mean_semesters' method, the mean of the two semester report GPAs — labelled an estimate (the school's own annual
 * formula is not assumed). Missing semesters are never treated as zero.
 */
export function annualGpa(pts: ReportPoint[], yearId: string, method: 'mean_semesters' | 'official_only'): AnnualGpa {
  const own = pts.filter((p) => p.report.academic_year_id === yearId);
  const official = own.filter((p) => p.category === 'annual' && p.gpa !== null).pop();
  if (official) return { value: official.gpa, kind: 'official', basis: `From the ${official.report.report_type === 'transcript' ? 'transcript' : 'end-of-year report'}` };
  if (method === 'official_only') return { value: null, kind: null, basis: 'Waiting for the end-of-year report' };
  const s1 = own.filter((p) => p.report.report_type === 'semester1' && p.gpa !== null).pop();
  const s2 = own.filter((p) => p.report.report_type === 'semester2' && p.gpa !== null).pop();
  if (s1 && s2) return { value: round2((s1.gpa! + s2.gpa!) / 2), kind: 'estimated', basis: 'Estimate: mean of the Semester 1 and Semester 2 report GPAs' };
  return { value: null, kind: null, basis: s1 || s2 ? 'Needs both semester reports' : 'No semester reports yet' };
}

/**
 * Cumulative GPA across eligible years. 'years' = mean of each year's annual GPA (official or estimated); the default
 * 'subjects' keeps the 2.x rule (credit-weighted subjects of one report per year) and is computed by the caller.
 */
export function cumulativeFromYears(pts: ReportPoint[], years: AcademicYear[], method: 'mean_semesters' | 'official_only', fromGrade: number) {
  const eligible = years.filter((y) => {
    const g = Number(String(y.grade_level).match(/\d+/)?.[0] ?? NaN);
    return Number.isNaN(g) || g >= fromGrade;
  });
  const vals = eligible.map((y) => ({ year: y, a: annualGpa(pts, y.id, method) })).filter((x) => x.a.value !== null);
  return { gpa: vals.length ? round2(vals.reduce((s, x) => s + x.a.value!, 0) / vals.length) : null, years: vals, estimated: vals.some((x) => x.a.kind === 'estimated') };
}

/** Subject GPA of one entry (re-exported for the overview tables). */
export { entryGpa };

/* ---------------- Recognition thresholds (compared in integer hundredths) ---------------- */

export type EffortTier = 'gold' | 'silver' | 'bronze';
/** Effort award tier for the AVERAGE EFFORT GRADE of an official report (1–4 scale): Gold 4.00, Silver ≥ 3.80,
 * Bronze ≥ 3.60. Never the GPA (2.2.0 wrongly used the GPA; corrected in 2.2.1). A higher tier implies the lower ones. */
export function effortTier(averageEffortGrade: number | null | undefined): EffortTier | null {
  if (atLeast(averageEffortGrade, 4)) return 'gold';
  if (atLeast(averageEffortGrade, 3.8)) return 'silver';
  if (atLeast(averageEffortGrade, 3.6)) return 'bronze';
  return null;
}
export const EFFORT_LABEL: Record<EffortTier, string> = { gold: 'Gold effort', silver: 'Silver effort', bronze: 'Bronze effort' };

/** Honour level for a subject average out of 7 (Honor Roll ≥ 6.0 reflects the school rule; the others are Student Hub milestones). */
export function honourLevel(average: number | null | undefined): 'excellence' | 'high' | 'honor' | null {
  if (atLeast(average, 6.75)) return 'excellence';
  if (atLeast(average, 6.5)) return 'high';
  if (atLeast(average, 6)) return 'honor';
  return null;
}
export const HONOUR_LABEL = { excellence: 'Academic Excellence', high: 'High Honors', honor: 'Honor Roll' } as const;
