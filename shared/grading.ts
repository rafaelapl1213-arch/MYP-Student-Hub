import type { Assessment, Criterion, Subject, Report, ReportEntry, AcademicYear, AcademicPeriod } from './schema';
import { CRITERIA } from './schema';

/**
 * School-specific grade conversions, transcribed exactly from the school's conversion document.
 * All conversions are deterministic table look-ups. Nothing is normalised to /32, scaled, or rounded across a boundary.
 */

export interface MypRow {
  myp: number;
  mined: number;
  /** Inclusive [min, max] totals for 4, 3, 2 and 1 assessed criteria (index 0 = four criteria). */
  ranges: [number, number][];
  usa: string;
  gpa: number;
}

export const SCHOOL_MYP_TABLE: MypRow[] = [
  { myp: 7, mined: 10.0, ranges: [[28, 32], [19, 24], [15, 16], [8, 8]], usa: 'A', gpa: 4 },
  { myp: 6, mined: 9.0, ranges: [[24, 27], [16, 18], [12, 14], [7, 7]], usa: 'A', gpa: 4 },
  { myp: 5, mined: 8.0, ranges: [[19, 23], [13, 15], [9, 11], [6, 6]], usa: 'A', gpa: 4 },
  { myp: 4, mined: 7.0, ranges: [[15, 18], [10, 12], [7, 8], [5, 5]], usa: 'B', gpa: 3 },
  { myp: 3, mined: 6.0, ranges: [[10, 14], [7, 9], [5, 6], [4, 4]], usa: 'C', gpa: 2 },
  { myp: 2, mined: 5.0, ranges: [[6, 9], [4, 6], [3, 4], [3, 3]], usa: 'D', gpa: 1 },
  { myp: 1, mined: 4.0, ranges: [[1, 5], [1, 3], [1, 2], [1, 2]], usa: 'F', gpa: 0 },
];

/** Column index for the number of assessed criteria (4 → 0, 3 → 1, 2 → 2, 1 → 3). */
const colFor = (count: number) => 4 - count;

export type ConversionStatus = 'ok' | 'missing' | 'zero_undefined' | 'invalid';
export interface Conversion {
  status: ConversionStatus;
  /** Criteria that have a level (0 counts as a real level). */
  assessed: Criterion[];
  total: number | null;
  max: number | null;
  myp: number | null;
  mined: number | null;
  usa: string | null;
  gpa: number | null;
  message: string;
}

const empty = (status: ConversionStatus, message: string, assessed: Criterion[] = [], total: number | null = null): Conversion => ({
  status, assessed, total, max: assessed.length ? assessed.length * 8 : null, myp: null, mined: null, usa: null, gpa: null, message,
});

/** Validate a table edited by the student: every column must cover 1..max without gaps or overlaps. */
export function validateTable(table: MypRow[]): string[] {
  const errors: string[] = [];
  for (let col = 0; col < 4; col++) {
    const max = (4 - col) * 8;
    const covered = new Array(max + 1).fill(0);
    for (const r of table) {
      const [lo, hi] = r.ranges[col];
      if (lo > hi || lo < 1 || hi > max) errors.push(`Grade ${r.myp}, ${4 - col} criteria: invalid range ${lo}–${hi}`);
      for (let t = Math.max(1, lo); t <= Math.min(max, hi); t++) covered[t]++;
    }
    for (let t = 1; t <= max; t++) if (covered[t] !== 1) errors.push(`${4 - col} criteria: total ${t} is ${covered[t] ? 'in more than one range' : 'not covered'}`);
  }
  return errors;
}

/** Convert a criterion total for a given number of assessed criteria using the school table. */
export function convertTotal(total: number, criteriaCount: number, table: MypRow[] = SCHOOL_MYP_TABLE): Conversion {
  if (!Number.isInteger(criteriaCount) || criteriaCount < 1 || criteriaCount > 4) return empty('invalid', 'Between 1 and 4 criteria must be assessed.');
  const max = criteriaCount * 8;
  if (!Number.isInteger(total) || total < 0 || total > max) return empty('invalid', `Total must be a whole number from 0 to ${max}.`);
  if (total === 0) return { ...empty('zero_undefined', 'A total of 0 is not defined in the school conversion table. Ask your school how it is converted.'), total, max };
  const row = table.find((r) => total >= r.ranges[colFor(criteriaCount)][0] && total <= r.ranges[colFor(criteriaCount)][1]);
  if (!row) return { ...empty('invalid', 'Total is not covered by the conversion table.'), total, max };
  return { status: 'ok', assessed: [], total, max, myp: row.myp, mined: row.mined, usa: row.usa, gpa: row.gpa, message: `${total}/${max} with ${criteriaCount} criteri${criteriaCount === 1 ? 'on' : 'a'} → MYP ${row.myp}` };
}

/** Convert one assessment's criterion levels. Missing ≠ zero: null levels are "not assessed". */
export function convertLevels(levels: Partial<Record<Criterion, number | null>>, table: MypRow[] = SCHOOL_MYP_TABLE): Conversion {
  const assessed = CRITERIA.filter((c) => levels[c] !== null && levels[c] !== undefined);
  if (!assessed.length) return empty('missing', 'No criteria have been assessed yet.');
  for (const c of assessed) {
    const v = levels[c] as number;
    if (!Number.isInteger(v) || v < 0 || v > 8) return empty('invalid', `Criterion ${c} must be a whole number from 0 to 8.`, assessed);
  }
  const total = assessed.reduce((s, c) => s + (levels[c] as number), 0);
  return { ...convertTotal(total, assessed.length, table), assessed };
}

export function mypRow(myp: number, table: MypRow[] = SCHOOL_MYP_TABLE) {
  return table.find((r) => r.myp === myp) ?? null;
}

/* ---------------- IBDP (school-reported conversion) ---------------- */

export interface IbRow {
  ib: number;
  mined: number;
  /** Inclusive MINED-average range in hundredths (decimal-safe). */
  minHundredths: number;
  maxHundredths: number;
  usa: string;
  gpa: number;
}
export const SCHOOL_IB_TABLE: IbRow[] = [
  { ib: 7, mined: 10.0, minHundredths: 1000, maxHundredths: 1000, usa: 'A', gpa: 4 },
  { ib: 6.5, mined: 9.5, minHundredths: 950, maxHundredths: 999, usa: 'A', gpa: 4 },
  { ib: 6, mined: 9.0, minHundredths: 900, maxHundredths: 949, usa: 'A', gpa: 4 },
  { ib: 5.5, mined: 8.5, minHundredths: 850, maxHundredths: 899, usa: 'A', gpa: 4 },
  { ib: 5, mined: 8.0, minHundredths: 800, maxHundredths: 849, usa: 'B', gpa: 3 },
  { ib: 4.5, mined: 7.5, minHundredths: 750, maxHundredths: 799, usa: 'B', gpa: 3 },
  { ib: 4, mined: 7.0, minHundredths: 700, maxHundredths: 749, usa: 'C', gpa: 2 },
  { ib: 3.5, mined: 6.5, minHundredths: 650, maxHundredths: 699, usa: 'C', gpa: 2 },
  { ib: 3, mined: 6.0, minHundredths: 600, maxHundredths: 649, usa: 'D', gpa: 1 },
  { ib: 2.5, mined: 5.5, minHundredths: 550, maxHundredths: 599, usa: 'D', gpa: 1 },
  { ib: 2, mined: 5.0, minHundredths: 500, maxHundredths: 549, usa: 'F', gpa: 0 },
  { ib: 1.5, mined: 4.5, minHundredths: 450, maxHundredths: 499, usa: 'F', gpa: 0 },
  { ib: 1, mined: 4.0, minHundredths: 400, maxHundredths: 449, usa: 'F', gpa: 0 },
];

/** Parse a MINED average string/number into hundredths WITHOUT rounding up across a boundary (9.499 → 949). */
export function toHundredths(v: number | string): number | null {
  const s = typeof v === 'number' ? v.toFixed(6) : v.trim().replace(',', '.');
  const m = s.match(/^(\d{1,2})(?:\.(\d+))?$/);
  if (!m) return null;
  return +m[1] * 100 + +((m[2] ?? '').padEnd(2, '0').slice(0, 2));
}

/** School-reported IB equivalent for a MINED average (truncated to hundredths; no rounding across boundaries). */
export function ibFromMinedAverage(avg: number | string): (IbRow & { status: 'ok' }) | { status: 'invalid' | 'undefined'; message: string } {
  const h = toHundredths(avg);
  if (h === null || h > 1000) return { status: 'invalid', message: 'MINED averages range from 0.00 to 10.00.' };
  const row = SCHOOL_IB_TABLE.find((r) => h >= r.minHundredths && h <= r.maxHundredths);
  if (!row) return { status: 'undefined', message: 'Averages below 4.00 are not defined in the school conversion table.' };
  return { ...row, status: 'ok' };
}
export function ibRow(ib: number) {
  return SCHOOL_IB_TABLE.find((r) => r.ib === ib) ?? null;
}
/** Official IB Diploma subject grades are integers 1–7; half points are school reporting equivalents only. */
export const isOfficialIbGrade = (v: number) => Number.isInteger(v) && v >= 1 && v <= 7;

/* ---------------- Subject predictions ---------------- */

export type PredictionMethod = 'latest' | 'mean' | 'best' | 'worst' | 'manual';
export interface EvidenceOptions {
  method: PredictionMethod;
  includeUnclassified: boolean;
  /** Use formative records marked "supporting evidence" for criteria that have no summative evidence. */
  includeFormativeSupport: boolean;
  periodIds?: Set<string> | null;
}

export interface SubjectPrediction {
  perCriterion: { criterion: Criterion; value: number | null; /** Exact mean of the evidence (null without evidence). */ average: number | null; source: 'summative' | 'unclassified' | 'formative_support' | 'teacher' | null; count: number; history: { date: string; level: number; title: string; classification: string }[] }[];
  conversion: Conversion;
  label: string;
  notes: string[];
  /** Recorded summative/formative counts for transparency. */
  counts: { summative: number; formative: number; unclassified: number; learning: number };
}

const byDate = (a: Assessment, b: Assessment) => (a.date === b.date ? a.created_at.localeCompare(b.created_at) : a.date.localeCompare(b.date));

/**
 * Estimate a subject's MYP grade from recorded evidence. This is an ESTIMATE: MYP final levels are a teacher's
 * best-fit judgement. Formative evidence and learning experiences are excluded unless the student turned the rule on.
 */
export function predictSubject(assessments: Assessment[], subject: Pick<Subject, 'id' | 'active_criteria'>, opts: EvidenceOptions, table: MypRow[] = SCHOOL_MYP_TABLE): SubjectPrediction {
  const own = assessments.filter((a) => a.subject_id === subject.id && a.source !== 'hypothetical' && a.source !== 'estimate' && (!opts.periodIds || (a.period_id && opts.periodIds.has(a.period_id))));
  const recorded = own.filter((a) => a.source === 'assessment').sort(byDate);
  const teacher = own.filter((a) => a.source === 'teacher_confirmed').sort(byDate);
  const counts = { summative: 0, formative: 0, unclassified: 0, learning: 0 };
  for (const a of recorded) counts[a.classification === 'learning' ? 'learning' : a.classification]++;
  const notes: string[] = [];
  const active = (subject.active_criteria?.length ? subject.active_criteria : CRITERIA) as Criterion[];

  const perCriterion = active.map((c) => {
    const pick = (list: Assessment[]) => list.filter((a) => a.levels[c] !== null && a.levels[c] !== undefined && (a.max_levels?.[c] ?? 8) === 8);
    if (opts.method === 'manual') {
      const t = pick(teacher);
      const last = t[t.length - 1];
      return { criterion: c, value: last ? (last.levels[c] as number) : null, average: last ? (last.levels[c] as number) : null, source: last ? ('teacher' as const) : null, count: t.length, history: t.map((a) => ({ date: a.date, level: a.levels[c] as number, title: a.title, classification: 'teacher_confirmed' })) };
    }
    const summ = pick(recorded.filter((a) => a.classification === 'summative'));
    const uncl = opts.includeUnclassified ? pick(recorded.filter((a) => a.classification === 'unclassified')) : [];
    let evidence = [...summ, ...uncl].sort(byDate);
    let source: 'summative' | 'unclassified' | 'formative_support' | null = summ.length ? 'summative' : uncl.length ? 'unclassified' : null;
    if (!evidence.length && opts.includeFormativeSupport) {
      evidence = pick(recorded.filter((a) => a.classification === 'formative' && a.supporting_evidence));
      if (evidence.length) source = 'formative_support';
    }
    const levels = evidence.map((a) => a.levels[c] as number);
    // The mean is kept exact; the estimate uses the conservative (lower) whole level. Teachers judge final levels
    // professionally, so rounding to the nearest level is not assumed. See shared/verify.ts for the alternatives.
    const average = levels.length ? levels.reduce((s, x) => s + x, 0) / levels.length : null;
    const value = !levels.length ? null : opts.method === 'latest' ? levels[levels.length - 1] : opts.method === 'best' ? Math.max(...levels) : opts.method === 'worst' ? Math.min(...levels) : Math.floor(average! + 1e-9);
    return { criterion: c, value, average, source, count: levels.length, history: evidence.map((a) => ({ date: a.date, level: a.levels[c] as number, title: a.title, classification: a.classification })) };
  });

  const levels = Object.fromEntries(perCriterion.map((p) => [p.criterion, p.value])) as Record<Criterion, number | null>;
  const conversion = convertLevels(levels, table);
  const missing = perCriterion.filter((p) => p.value === null).map((p) => p.criterion);
  if (missing.length && conversion.status === 'ok') notes.push(`Based on ${conversion.assessed.length} of ${active.length} criteria (no evidence yet for ${missing.join(', ')}), using the ${conversion.assessed.length}-criteria column.`);
  if (perCriterion.some((p) => p.source === 'unclassified')) notes.push('Includes records not yet classified as summative or formative. Review them in Grades → Needs review.');
  if (perCriterion.some((p) => p.source === 'formative_support')) notes.push('Uses formative evidence marked as supporting evidence for criteria without summative results (your school-rule setting).');
  if (own.some((a) => a.source === 'assessment' && a.classification === 'formative')) notes.push('Formative results are shown separately and are not counted.');
  const methodLabel = { latest: 'most recent level per criterion', mean: 'average level per criterion (lower whole level)', best: 'highest level per criterion', worst: 'lowest level per criterion', manual: 'teacher-confirmed levels' }[opts.method];
  const label = conversion.status === 'ok' ? `Estimate from ${methodLabel}` : conversion.message;
  return { perCriterion, conversion, label, notes, counts };
}

/* ---------------- GPA ---------------- */

export interface GpaInput {
  subject_id: string | null;
  subject_name: string;
  gpa: number | null;
  credits: number;
}
/** Credit-weighted mean of subject GPA values. Subjects without a GPA value are excluded (never treated as 0). */
export function weightedGpa(items: GpaInput[]): { gpa: number | null; credits: number; excluded: string[] } {
  let sum = 0;
  let credits = 0;
  const excluded: string[] = [];
  for (const i of items) {
    if (i.gpa === null || i.gpa === undefined || !(i.credits > 0)) {
      excluded.push(i.subject_name);
      continue;
    }
    sum += i.gpa * i.credits;
    credits += i.credits;
  }
  return { gpa: credits ? Math.round((sum / credits) * 100) / 100 : null, credits, excluded };
}

/** Subject GPA from a report entry: explicit GPA wins, then the MYP grade via the school table, then IB equivalent. */
export function entryGpa(e: ReportEntry, programme: string, table: MypRow[] = SCHOOL_MYP_TABLE): number | null {
  if (e.gpa !== null && e.gpa !== undefined) return e.gpa;
  if (programme === 'ibdp') {
    if (e.ib_grade !== null) return ibRow(e.ib_grade)?.gpa ?? null;
    if (e.mined !== null) {
      const r = ibFromMinedAverage(e.mined);
      return r.status === 'ok' ? r.gpa : null;
    }
    return null;
  }
  if (e.myp_grade !== null && e.myp_grade >= 1) return mypRow(e.myp_grade, table)?.gpa ?? null;
  return null;
}

const FINALITY: Record<string, number> = { transcript: 6, end_of_year: 5, semester2: 4, interim2: 3, semester1: 2, interim1: 1, custom: 0 };
/** 2.2.0: examination reports and reports marked as imported in error never count toward GPA. */
const gpaEligible = (r: Report) => r.verified && !r.invalid && r.report_type !== 'exam';

/**
 * Which reports count toward cumulative GPA. If the student ticked reports explicitly, those are used; otherwise the
 * most final verified report of each academic year (so Interim 1 + Semester 1 never double-count the same work).
 */
export function gpaReports(reports: Report[], years: AcademicYear[], fromGrade = 9): Report[] {
  const eligibleYear = (y?: AcademicYear) => {
    const g = Number(String(y?.grade_level ?? '').match(/\d+/)?.[0] ?? NaN);
    return Number.isNaN(g) ? true : g >= fromGrade;
  };
  const verified = reports.filter((r) => gpaEligible(r) && eligibleYear(years.find((y) => y.id === r.academic_year_id)));
  const explicit = verified.filter((r) => r.counts_for_gpa);
  if (explicit.length) {
    // Never count two reports from the same year: keep the most final one and say so.
    const byYear = new Map<string, Report>();
    for (const r of explicit) {
      const k = r.academic_year_id ?? 'none';
      const cur = byYear.get(k);
      if (!cur || FINALITY[r.report_type] > FINALITY[cur.report_type]) byYear.set(k, r);
    }
    return [...byYear.values()];
  }
  const byYear = new Map<string, Report>();
  for (const r of verified) {
    const k = r.academic_year_id ?? 'none';
    const cur = byYear.get(k);
    if (!cur || FINALITY[r.report_type] > FINALITY[cur.report_type] || (FINALITY[r.report_type] === FINALITY[cur.report_type] && (r.issue_date ?? '') > (cur.issue_date ?? ''))) byYear.set(k, r);
  }
  return [...byYear.values()];
}

export function reportGpa(r: Report, programme: string, credits: (subjectId: string | null) => number, table?: MypRow[]) {
  return weightedGpa(r.entries.map((e) => ({ subject_id: e.subject_id, subject_name: e.subject_name, gpa: entryGpa(e, programme, table), credits: credits(e.subject_id) })));
}

export function cumulativeGpa(reports: Report[], years: AcademicYear[], credits: (subjectId: string | null) => number, fromGrade = 9, table?: MypRow[]) {
  const used = gpaReports(reports, years, fromGrade);
  const items: GpaInput[] = [];
  for (const r of used) {
    const prog = years.find((y) => y.id === r.academic_year_id)?.programme ?? 'myp';
    for (const e of r.entries) items.push({ subject_id: e.subject_id, subject_name: e.subject_name, gpa: entryGpa(e, prog, table), credits: credits(e.subject_id) });
  }
  return { ...weightedGpa(items), reports: used };
}

/* ---------------- Report analysis ---------------- */

export interface SubjectComparison {
  subject_id: string | null;
  subject_name: string;
  official: number | null;
  estimated: number | null;
  difference: number | null;
  status: 'consistent' | 'higher_than_recorded' | 'lower_than_recorded' | 'no_evidence' | 'no_official';
  possibleFactors: string[];
  official_mined: number | null;
  official_usa: string | null;
  official_gpa: number | null;
  summativeCount: number;
  formativeCount: number;
  criteria: { criterion: Criterion; official: number | null; estimated: number | null }[];
}

export function compareReport(report: Report, assessments: Assessment[], subjects: Subject[], periods: AcademicPeriod[], opts: Omit<EvidenceOptions, 'periodIds'>, table: MypRow[] = SCHOOL_MYP_TABLE): SubjectComparison[] {
  // Evidence window: the report's period plus any periods nested inside it (an interim inside its semester).
  let periodIds: Set<string> | null = null;
  if (report.period_id) {
    periodIds = new Set([report.period_id, ...periods.filter((p) => p.parent_id === report.period_id).map((p) => p.id)]);
  }
  return report.entries.map((e) => {
    const subject = subjects.find((s) => s.id === e.subject_id);
    const pred = subject ? predictSubject(assessments, subject, { ...opts, periodIds: periodIds && assessments.some((a) => a.subject_id === subject.id && a.period_id && periodIds!.has(a.period_id)) ? periodIds : null }, table) : null;
    const estimated = pred?.conversion.status === 'ok' ? pred.conversion.myp : null;
    const official = e.myp_grade ?? null;
    const difference = official !== null && estimated !== null ? official - estimated : null;
    const factors: string[] = [];
    if (difference && difference > 0) factors.push('An assessment that is not recorded in the app', 'Teacher professional (best-fit) judgement', 'Additional supporting evidence', 'More recent criterion achievement', 'A different reporting methodology');
    if (difference && difference < 0) factors.push('An assessment that is not recorded in the app', 'Teacher professional (best-fit) judgement across the whole period', 'Some recorded results may belong to a different period', 'A different reporting methodology');
    if (pred && pred.notes.some((n) => n.startsWith('Based on'))) factors.push('Not all criteria have recorded evidence in the app');
    const row = official ? mypRow(official, table) : null;
    return {
      subject_id: e.subject_id,
      subject_name: e.subject_name,
      official,
      estimated,
      difference,
      status: official === null ? 'no_official' : estimated === null ? 'no_evidence' : difference === 0 ? 'consistent' : difference! > 0 ? 'higher_than_recorded' : 'lower_than_recorded',
      possibleFactors: factors,
      official_mined: e.mined ?? row?.mined ?? null,
      official_usa: e.usa ?? row?.usa ?? null,
      official_gpa: e.gpa ?? row?.gpa ?? null,
      summativeCount: pred?.counts.summative ?? 0,
      formativeCount: pred?.counts.formative ?? 0,
      criteria: CRITERIA.map((c) => ({ criterion: c, official: e.criteria?.[c] ?? null, estimated: pred?.perCriterion.find((p) => p.criterion === c)?.value ?? null })),
    };
  });
}

/** Compare two reports subject by subject (e.g. Interim 1 vs Semester 1). */
export function compareReports(a: Report, b: Report) {
  const names = new Map<string, { name: string; a: number | null; b: number | null }>();
  const key = (e: ReportEntry) => e.subject_id ?? e.subject_name.toLowerCase();
  for (const e of a.entries) names.set(key(e), { name: e.subject_name, a: e.myp_grade ?? e.ib_grade, b: null });
  for (const e of b.entries) {
    const cur = names.get(key(e)) ?? { name: e.subject_name, a: null, b: null };
    cur.b = e.myp_grade ?? e.ib_grade;
    names.set(key(e), cur);
  }
  return [...names.values()].map((r) => ({ ...r, change: r.a !== null && r.b !== null ? r.b - r.a : null }));
}

export type GradeDisplay = 'myp' | 'mined' | 'usa' | 'gpa' | 'criteria' | 'raw';
export function formatConversion(c: Conversion, display: GradeDisplay): string {
  if (c.status !== 'ok') return c.status === 'zero_undefined' ? '0 — rule needed' : '—';
  switch (display) {
    case 'mined':
      return c.mined!.toFixed(1);
    case 'usa':
      return c.usa!;
    case 'gpa':
      return c.gpa!.toFixed(1);
    case 'raw':
    case 'criteria':
      return `${c.total}/${c.max}`;
    default:
      return String(c.myp);
  }
}

/* ---------------- Academic history (2.1.0) ---------------- */

export interface HistoryRow {
  year: AcademicYear;
  /** The one report used for this year (most final verified one, or the one ticked), or null. */
  report: Report | null;
  /** All reports of the year, oldest first. */
  reports: Report[];
  /** Year GPA computed from the report's official grades by the school rules; null when not computable. */
  gpa: number | null;
  /** GPA printed on the report, shown separately (never mixed with the computed one). */
  official_gpa: number | null;
  /** Cumulative GPA up to and including this year (only years from `fromGrade` count). */
  cumulative: number | null;
}

/**
 * Year-by-year GPA progression. Each year contributes at most one report (gpaReports), so Interim 1, Semester 1 and
 * the final report of the same year are never counted twice. Years before `fromGrade` are listed but not counted.
 */
export function historyRows(years: AcademicYear[], reports: Report[], credits: (subjectId: string | null) => number, fromGrade = 9, table?: MypRow[]): HistoryRow[] {
  const sorted = [...years].sort((a, b) => a.start_date.localeCompare(b.start_date));
  const used = gpaReports(reports, years, -1);
  return sorted.map((y, i) => {
    const report = used.find((r) => r.academic_year_id === y.id) ?? null;
    const gpa = report ? reportGpa(report, y.programme, credits, table).gpa : null;
    const upTo = new Set(sorted.slice(0, i + 1).map((x) => x.id));
    const cum = cumulativeGpa(reports.filter((r) => upTo.has(r.academic_year_id ?? '')), years, credits, fromGrade, table);
    return {
      year: y,
      report,
      reports: reports.filter((r) => r.academic_year_id === y.id).sort((a, b) => (a.issue_date ?? '').localeCompare(b.issue_date ?? '')),
      gpa,
      official_gpa: report?.official_gpa ?? null,
      cumulative: cum.reports.length ? cum.gpa : null,
    };
  });
}

const subjKey = (s: string) => {
  const k = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(hl|sl|myp|ib|dp)\b/g, '').replace(/[^a-z]+/g, ' ').trim();
  return /^(math|matem)/.test(k) ? 'math' : k;
};

/** Subject × year matrix of official report grades (the report used for each year). Grades stay in their own system. */
export function subjectAcrossYears(rows: HistoryRow[]): { name: string; cells: (null | { grade: number | null; system: 'myp' | 'ib' | null; mined: number | null; usa: string | null })[] }[] {
  const map = new Map<string, { name: string; cells: any[] }>();
  rows.forEach((r, i) => {
    for (const e of r.report?.entries ?? []) {
      const k = subjKey(e.subject_name) || e.subject_name;
      if (!map.has(k)) map.set(k, { name: e.subject_name, cells: rows.map(() => null) });
      map.get(k)!.cells[i] = { grade: e.myp_grade ?? e.ib_grade ?? null, system: e.myp_grade !== null ? 'myp' : e.ib_grade !== null ? 'ib' : null, mined: e.mined, usa: e.usa };
    }
  });
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** A report of the same type for the same year already exists (shown as a duplicate warning with a comparison). */
export function duplicateReport(reports: Report[], yearId: string | null, type: Report['report_type'], exceptId?: string): Report | null {
  if (type === 'custom') return null;
  return reports.find((r) => r.academic_year_id === yearId && r.report_type === type && r.id !== exceptId) ?? null;
}

/** Human-readable differences between two sets of report entries (matched by subject name). */
export function reportDiff(before: ReportEntry[], after: ReportEntry[]): string[] {
  const out: string[] = [];
  const show = (e?: ReportEntry) => (e ? String(e.myp_grade ?? e.ib_grade ?? e.mined ?? '—') : 'missing');
  const names = new Set([...before, ...after].map((e) => subjKey(e.subject_name)));
  for (const k of names) {
    const a = before.find((e) => subjKey(e.subject_name) === k);
    const b = after.find((e) => subjKey(e.subject_name) === k);
    const changed = !a || !b || a.myp_grade !== b.myp_grade || a.ib_grade !== b.ib_grade || a.mined !== b.mined || a.usa !== b.usa || JSON.stringify(a.criteria) !== JSON.stringify(b.criteria);
    if (changed) out.push(`${(b ?? a)!.subject_name}: ${show(a)} → ${show(b)}`);
  }
  return out;
}

/**
 * Catch-up rule: when a catch-up assessment (catch_up: true, original_id set) has a recorded result,
 * any result recorded against the original is superseded and must not count as a second grade.
 * Nothing is deleted or changed — the superseded record is only left out of calculations.
 */
export function supersededByCatchUp(assessments: Pick<Assessment, 'id' | 'assignment_id' | 'source'>[], assignments: { id: string; catch_up?: boolean; original_id?: string | null }[]): Set<string> {
  const graded = new Set(assessments.filter((a) => a.assignment_id && (a.source === 'assessment' || a.source === 'teacher_confirmed')).map((a) => a.assignment_id!));
  const replaced = new Set(assignments.filter((t) => t.catch_up && t.original_id && graded.has(t.id)).map((t) => t.original_id!));
  return new Set(assessments.filter((a) => a.assignment_id && replaced.has(a.assignment_id)).map((a) => a.id));
}
export function countedAssessments<T extends Pick<Assessment, 'id' | 'assignment_id' | 'source'>>(assessments: T[], assignments: { id: string; catch_up?: boolean; original_id?: string | null }[]): T[] {
  const out = supersededByCatchUp(assessments, assignments);
  return out.size ? assessments.filter((a) => !out.has(a.id)) : assessments;
}
