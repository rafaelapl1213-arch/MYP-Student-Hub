import type { Assessment, Criterion, Subject } from './schema';

/** Standard MYP grade boundaries (sum of four criteria, each 0–8, max 32). Lower bound for grades 1..7. */
export const STANDARD_BOUNDARIES = [1, 6, 10, 15, 19, 24, 28] as const;

export const BOUNDARY_TABLE = [
  { grade: 7, min: 28, max: 32 },
  { grade: 6, min: 24, max: 27 },
  { grade: 5, min: 19, max: 23 },
  { grade: 4, min: 15, max: 18 },
  { grade: 3, min: 10, max: 14 },
  { grade: 2, min: 6, max: 9 },
  { grade: 1, min: 1, max: 5 },
];

export function maxTotal(criteriaCount: number) {
  return criteriaCount * 8;
}

/** Convert a criterion total to a 1–7 grade using the given lower-bound boundaries. Returns 0 for a total of 0. */
export function gradeFromTotal(total: number, boundaries: readonly number[] = STANDARD_BOUNDARIES): number {
  if (!Number.isFinite(total) || total < 0) throw new RangeError('Total must be a non-negative number');
  if (boundaries.length !== 7) throw new RangeError('Boundaries must list 7 lower bounds');
  let grade = 0;
  for (let g = 0; g < 7; g++) if (total >= boundaries[g]) grade = g + 1;
  return grade;
}

export function boundariesFor(subject?: Pick<Subject, 'boundaries'> | null): readonly number[] {
  return subject?.boundaries ?? STANDARD_BOUNDARIES;
}
export function activeCriteria(subject?: Pick<Subject, 'active_criteria'> | null): Criterion[] {
  return (subject?.active_criteria as Criterion[] | undefined)?.length ? (subject!.active_criteria as Criterion[]) : ['A', 'B', 'C', 'D'];
}

/** Normalise a raw level marked out of `max` (e.g. a task marked /6) onto 0–8. Teachers sometimes use tasks that only reach level 6. */
export function normaliseLevel(level: number, max = 8): number {
  if (max <= 0) return 0;
  return Math.round((Math.min(level, max) / max) * 8 * 100) / 100;
}

export interface AssessmentTotal {
  complete: boolean;
  total: number | null;
  grade: number | null;
  missing: Criterion[];
}

/** The total and indicative grade for a single assessment — only when every active criterion was assessed. */
export function assessmentTotal(a: Pick<Assessment, 'levels'>, subject?: Pick<Subject, 'active_criteria' | 'boundaries'> | null): AssessmentTotal {
  const crit = activeCriteria(subject);
  const missing = crit.filter((c) => a.levels[c] === null || a.levels[c] === undefined);
  if (missing.length) return { complete: false, total: null, grade: null, missing };
  const total = crit.reduce((s, c) => s + (a.levels[c] as number), 0);
  return { complete: true, total, grade: gradeFromTotal(total, boundariesFor(subject)), missing: [] };
}

export type Method = 'latest' | 'mean' | 'best';

export interface CriterionSummary {
  criterion: Criterion;
  count: number;
  latest: number | null;
  mean: number | null;
  best: number | null;
  history: { date: string; level: number; title: string }[];
  teacherConfirmed: number | null;
  estimate: number | null;
}

export interface SubjectGradeSummary {
  criteria: CriterionSummary[];
  /** Indicative level per criterion using the chosen method (rounded). */
  indicative: Partial<Record<Criterion, number>>;
  indicativeTotal: number | null;
  indicativeGrade: number | null;
  teacherTotal: number | null;
  teacherGrade: number | null;
  estimateTotal: number | null;
  estimateGrade: number | null;
  explanation: string[];
}

const byDate = (a: { date: string; created_at?: string }, b: { date: string; created_at?: string }) =>
  a.date === b.date ? String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')) : a.date.localeCompare(b.date);

/**
 * Summarise a subject's criterion levels. Recorded assessment results, student estimates and teacher-confirmed
 * levels are kept separate. Hypothetical records are excluded. The indicative grade is NOT an official IB grade:
 * final MYP grades are a teacher's best-fit judgement of the student's achievement level per criterion.
 */
export function summariseSubject(
  assessments: Assessment[],
  subject: Pick<Subject, 'active_criteria' | 'boundaries' | 'id'>,
  method: Method = 'latest',
): SubjectGradeSummary {
  const crit = activeCriteria(subject);
  const own = assessments.filter((a) => a.subject_id === subject.id);
  const recorded = own.filter((a) => a.source === 'assessment').sort(byDate);
  const teacher = own.filter((a) => a.source === 'teacher_confirmed').sort(byDate);
  const estimates = own.filter((a) => a.source === 'estimate').sort(byDate);

  const criteria: CriterionSummary[] = crit.map((c) => {
    const history = recorded
      .filter((a) => a.levels[c] !== null && a.levels[c] !== undefined)
      .map((a) => ({ date: a.date, level: normaliseLevel(a.levels[c] as number, a.max_levels?.[c] ?? 8), title: a.title }));
    const levels = history.map((h) => h.level);
    const lastWith = <T extends Assessment>(list: T[]) => {
      for (let i = list.length - 1; i >= 0; i--) if (list[i].levels[c] !== null && list[i].levels[c] !== undefined) return list[i].levels[c] as number;
      return null;
    };
    return {
      criterion: c,
      count: levels.length,
      latest: levels.length ? levels[levels.length - 1] : null,
      mean: levels.length ? round2(levels.reduce((s, x) => s + x, 0) / levels.length) : null,
      best: levels.length ? Math.max(...levels) : null,
      history,
      teacherConfirmed: lastWith(teacher),
      estimate: lastWith(estimates),
    };
  });

  const indicative: Partial<Record<Criterion, number>> = {};
  for (const cs of criteria) {
    const v = method === 'latest' ? cs.latest : method === 'mean' ? cs.mean : cs.best;
    if (v !== null) indicative[cs.criterion] = Math.round(v);
  }
  const b = boundariesFor(subject);
  const sumIf = (vals: (number | null | undefined)[]) => (vals.every((v) => v !== null && v !== undefined) ? (vals as number[]).reduce((s, v) => s + v, 0) : null);
  const indicativeTotal = sumIf(crit.map((c) => indicative[c]));
  const teacherTotal = sumIf(criteria.map((c) => c.teacherConfirmed));
  const estimateTotal = sumIf(criteria.map((c) => c.estimate));

  const methodLabel = method === 'latest' ? 'most recent recorded level' : method === 'mean' ? 'mean of recorded levels, rounded' : 'highest recorded level';
  const explanation: string[] = [];
  if (indicativeTotal === null) {
    const missing = criteria.filter((c) => indicative[c.criterion] === undefined).map((c) => c.criterion);
    explanation.push(`No indicative grade yet: criteria ${missing.join(', ')} have no recorded assessment results.`);
  } else {
    explanation.push(
      `Indicative total = ${crit.map((c) => `${c} ${indicative[c]}`).join(' + ')} = ${indicativeTotal} (${methodLabel} per criterion) → grade ${gradeFromTotal(indicativeTotal, b)} using boundaries ${describeBoundaries(b, crit.length * 8)}.`,
    );
    explanation.push('This is an indicative calculation from your own records, not an official IB grade. Your teacher decides final levels by best-fit judgement.');
  }
  return {
    criteria,
    indicative,
    indicativeTotal,
    indicativeGrade: indicativeTotal === null ? null : gradeFromTotal(indicativeTotal, b),
    teacherTotal,
    teacherGrade: teacherTotal === null ? null : gradeFromTotal(teacherTotal, b),
    estimateTotal,
    estimateGrade: estimateTotal === null ? null : gradeFromTotal(estimateTotal, b),
    explanation,
  };
}

export function describeBoundaries(b: readonly number[], max = 32): string {
  return b.map((lo, i) => `${i + 1}: ${lo}–${i < 6 ? b[i + 1] - 1 : max}`).join(', ');
}

/**
 * Improvement simulator: the smallest total increase needed to reach a target grade from the given levels,
 * and one way to distribute it (raising the lowest criteria first).
 */
export function pathToTarget(levels: Partial<Record<Criterion, number>>, crit: Criterion[], target: number, boundaries: readonly number[] = STANDARD_BOUNDARIES) {
  const current = crit.reduce((s, c) => s + (levels[c] ?? 0), 0);
  const needed = boundaries[target - 1];
  if (needed === undefined) throw new RangeError('Target must be 1–7');
  const gap = Math.max(0, needed - current);
  const plan: Record<string, number> = Object.fromEntries(crit.map((c) => [c, levels[c] ?? 0]));
  let remaining = gap;
  while (remaining > 0) {
    const candidates = crit.filter((c) => plan[c] < 8).sort((a, b) => plan[a] - plan[b]);
    if (!candidates.length) break;
    plan[candidates[0]] += 1;
    remaining--;
  }
  return { current, needed, gap, achievable: remaining === 0, plan: plan as Record<Criterion, number> };
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
