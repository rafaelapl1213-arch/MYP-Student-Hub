import type { Assessment, Criterion, GradeCheck, Subject } from './schema';
import { convertLevels, convertTotal, predictSubject, SCHOOL_MYP_TABLE, type Conversion, type EvidenceOptions, type MypRow } from './grading';

/**
 * "Grades to verify": situations where a student may want to clarify an expected grade with the teacher.
 * Everything here is an illustrative scenario. Nothing changes recorded levels, conversion tables or report grades,
 * and nothing implies the student is owed a higher level: MYP levels are a teacher's professional judgement.
 */

export interface DecimalAverage {
  criterion: Criterion;
  /** Exact mean of the recorded evidence, e.g. 6.75. */
  average: number;
  /** Lower adjacent whole level — the default planning scenario. */
  conservative: number;
  /** Higher adjacent whole level — a possible outcome, not a guarantee. */
  higher: number;
  count: number;
}

export interface BoundaryAlert {
  total: number;
  max: number;
  criteriaCount: number;
  grade: number;
  nextGrade: number;
  nextMin: number;
  needed: 1;
}

/** The next MYP grade is exactly one criterion point away. Single-criterion results are not flagged: there every
 * level is its own grade, so the alert would fire on nearly every result without meaning anything. */
export function oneBelowBoundary(c: Conversion, table: MypRow[] = SCHOOL_MYP_TABLE): BoundaryAlert | null {
  if (c.status !== 'ok' || c.total === null || c.max === null || c.myp === null || c.myp >= 7) return null;
  const count = c.max / 8;
  if (count < 2) return null;
  const next = table.find((r) => r.myp === c.myp! + 1);
  if (!next) return null;
  const nextMin = next.ranges[4 - count][0];
  if (c.total + 1 !== nextMin) return null;
  const check = convertTotal(nextMin, count, table);
  if (check.myp !== next.myp) return null;
  return { total: c.total, max: c.max, criteriaCount: count, grade: c.myp, nextGrade: next.myp, nextMin, needed: 1 };
}

export interface SubjectVerification {
  subject_id: string;
  decimals: DecimalAverage[];
  boundary: BoundaryAlert | null;
  /** Estimate shown in Grades (unchanged by this module). */
  estimate: Conversion;
  /** Every uncertain criterion at its lower level / higher level. */
  conservative: Conversion | null;
  higher: Conversion | null;
  /** Changes whenever the evidence behind the alert changes, so an old confirmation can be marked as outdated. */
  fingerprint: string;
}

export function verifySubject(assessments: Assessment[], subject: Pick<Subject, 'id' | 'active_criteria'>, opts: EvidenceOptions, table: MypRow[] = SCHOOL_MYP_TABLE): SubjectVerification | null {
  const p = predictSubject(assessments, subject, opts, table);
  const decimals: DecimalAverage[] = [];
  for (const c of p.perCriterion) {
    if (c.average === null || c.source === 'teacher') continue;
    const lo = Math.floor(c.average + 1e-9);
    if (Math.abs(c.average - lo) < 1e-9) continue;
    decimals.push({ criterion: c.criterion, average: Math.round(c.average * 100) / 100, conservative: lo, higher: lo + 1, count: c.count });
  }
  const assessedCount = p.perCriterion.filter((c) => c.value !== null).length;
  const boundary = assessedCount >= 2 ? oneBelowBoundary(p.conversion, table) : null;
  if (!decimals.length && !boundary) return null;
  const at = (pick: 'conservative' | 'higher') => {
    if (!decimals.length) return null;
    const levels = Object.fromEntries(p.perCriterion.map((c) => [c.criterion, decimals.find((d) => d.criterion === c.criterion)?.[pick] ?? c.value]));
    return convertLevels(levels, table);
  };
  const fingerprint = p.perCriterion.map((c) => `${c.criterion}:${c.average === null ? '-' : c.average.toFixed(3)}:${c.count}`).join('|') + `|${p.conversion.total ?? '-'}`;
  return { subject_id: subject.id, decimals, boundary, estimate: p.conversion, conservative: at('conservative'), higher: at('higher'), fingerprint };
}

export type VerifyState = 'recommended' | 'discussed' | 'confirmed' | 'dismissed' | 'outdated';

/** How the saved follow-up relates to the current calculation. New evidence makes an earlier confirmation "outdated"
 * and brings a dismissed alert back. */
export function verifyState(v: SubjectVerification, check: GradeCheck | null | undefined): VerifyState {
  if (!check || check.status === 'open') return 'recommended';
  if (check.fingerprint && check.fingerprint !== v.fingerprint) return check.status === 'dismissed' ? 'recommended' : 'outdated';
  return check.status;
}

export const VERIFY_LABEL: Record<VerifyState, string> = {
  recommended: 'Teacher verification recommended',
  discussed: 'Discussed with teacher',
  confirmed: 'Teacher-confirmed expectation',
  dismissed: 'Dismissed',
  outdated: 'New evidence since your last check — it may no longer apply',
};

export const boundaryMessage = (b: BoundaryAlert) =>
  `You are one criterion point below a Grade ${b.nextGrade} (${b.total}/${b.max}; Grade ${b.nextGrade} starts at ${b.nextMin}/${b.max}). Consider verifying your achievement levels with your teacher and discussing the available academic evidence.`;

/** Criterion-level verification is an MYP concept; IBDP and other programmes use their own (valid) decimal scales. */
export const verificationApplies = (programme: string | null | undefined) => programme === 'myp';
