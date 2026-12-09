/**
 * 2.2.0 achievements. Every achievement is DERIVED from the student's records; only the unlock history is stored
 * (table `achievements`, one row per achievement with the stable id `ach-<key>`, so two devices never duplicate it).
 *
 * Rules that apply to all of them:
 *  - Official results only come from usable reports (verified, not marked as imported in error). Exam reports never
 *    count; interims never stand in for semesters. Estimates never unlock anything.
 *  - Thresholds are compared in integer hundredths (3.6 means ≥ 3.60, never 3.5999).
 *  - A higher tier implies the lower ones (they unlock together, celebrated once as the highest).
 *  - No daily streaks: consistency is "different days within a window" or totals, so a missed day never resets anything.
 *  - Corrections: if nothing qualifies any more, the unlock is marked revoked (kept for transparency); if it
 *    qualifies again, it is restored with its ORIGINAL unlock date.
 *  - Historical imports unlock with the historical date (the report's date), flagged `historical`, shown as one summary.
 */
import type { AcademicPeriod, AcademicYear, Assignment, Exam, StudySession, Subject } from './schema';
import { atLeast, hundredths, reportPoints, type ReportPoint } from './gpa';
import { dateReached, studyIntervals, studyStats, type StudyStats } from './companions';
import { todayIn, addDays, startOfWeek, isValidTimeZone, systemTimeZone } from './dates';
import { SCHOOL_MYP_TABLE, type MypRow } from './grading';
import { reportSemesterId } from './semesters';

export const RANKS = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'legendary'] as const;
export type Rank = (typeof RANKS)[number];
export const RANK_LABEL: Record<Rank, string> = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold', platinum: 'Platinum', diamond: 'Diamond', legendary: 'Legendary' };
export const CATEGORIES = ['effort', 'academic', 'study', 'consistency', 'productivity'] as const;
export type AchCategory = (typeof CATEGORIES)[number];
export const CATEGORY_NAME: Record<AchCategory, string> = { effort: 'Effort awards', academic: 'Academic', study: 'Study time', consistency: 'Consistency', productivity: 'Productivity' };

export interface Earned { on: string; source: string; year_id: string | null; period_id: string | null }
export interface Progress { current: number; target: number; unit: string }
export interface Evaluation { earned: Earned | null; progress: Progress | null }

export interface AchContext {
  points: ReportPoint[];
  study: StudyStats;
  tz: string;
  today: string;
  years: AcademicYear[];
  periods: AcademicPeriod[];
  subjects: Subject[];
  assignments: Assignment[];
  sessions: StudySession[];
  exams: Exam[];
}

export interface AchievementDef {
  key: string;
  name: string;
  description: string;
  category: AchCategory;
  rank: Rank;
  requirement: string;
  /** Icon name (lucide) shown on the medal. */
  icon: string;
  /** Same family: a higher tier implies the lower ones; only the highest new one is celebrated. */
  family?: string;
  evaluate: (c: AchContext) => Evaluation;
}

/* ------------------------------------------------------------- helpers */

const reportDate = (p: ReportPoint) => p.report.issue_date ?? p.year?.end_date ?? p.report.created_at.slice(0, 10);
const earnedFrom = (p: ReportPoint, c: AchContext): Earned => ({ on: reportDate(p), source: `report:${p.report.id}`, year_id: p.report.academic_year_id, period_id: reportSemesterId(p.report, c.periods as any) });
/** Official semester reports, plus annual reports for years without semester reports (no double counting). */
const officialSeq = (c: AchContext) => {
  const withSem = new Set(c.points.filter((p) => p.category === 'semester').map((p) => p.report.academic_year_id));
  return c.points.filter((p) => p.category === 'semester' || (p.category === 'annual' && !withSem.has(p.report.academic_year_id)));
};
const firstWhere = (list: ReportPoint[], c: AchContext, ok: (p: ReportPoint) => boolean): Earned | null => {
  const hit = list.find(ok);
  return hit ? earnedFrom(hit, c) : null;
};
const best = (list: ReportPoint[], f: (p: ReportPoint) => number | null) => list.reduce<number | null>((m, p) => { const v = f(p); return v === null ? m : m === null || v > m ? v : m; }, null);
const yearOfDate = (c: AchContext, d: string) => c.years.find((y) => y.start_date <= d && d <= y.end_date)?.id ?? null;
const studyEarned = (c: AchContext, on: string | null, source = 'study'): Earned | null => (on ? { on, source, year_id: yearOfDate(c, on), period_id: null } : null);

/** 2.2.1: effort awards use the AVERAGE EFFORT GRADE (1–4) of an official report — never the GPA. */
function effortAward(key: string, name: string, rank: Rank, min: number): AchievementDef {
  return {
    key, name, rank, category: 'effort', family: 'effort', icon: 'Award',
    description: `An average effort grade of ${min.toFixed(2)} or higher (out of 4) on an official semester or annual report. Based on your effort grades, not your GPA. A personal milestone in this app — not an official school award.`,
    requirement: `Average effort grade ≥ ${min.toFixed(2)} / 4`,
    evaluate: (c) => {
      const list = officialSeq(c);
      return { earned: firstWhere(list, c, (p) => atLeast(p.effort, min)), progress: { current: best(list, (p) => p.effort) ?? 0, target: min, unit: 'effort' } };
    },
  };
}
function averageAward(key: string, name: string, rank: Rank, min: number, family: string): AchievementDef {
  return {
    key, name, rank, category: 'academic', family, icon: 'GraduationCap',
    description: `An average subject grade of ${min} or higher on an official semester or annual report.`,
    requirement: `Official average ≥ ${min}`,
    evaluate: (c) => {
      const list = officialSeq(c);
      return { earned: firstWhere(list, c, (p) => atLeast(p.average, min)), progress: { current: best(list, (p) => p.average) ?? 0, target: min, unit: 'average' } };
    },
  };
}
function improvement(key: string, name: string, rank: Rank, delta: number): AchievementDef {
  return {
    key, name, rank, category: 'academic', family: 'improvement', icon: 'TrendingUp',
    description: `Raise your official average by ${delta.toFixed(1)} or more from one official report to the next.`,
    requirement: `+${delta.toFixed(1)} average between consecutive official reports`,
    evaluate: (c) => {
      const list = officialSeq(c);
      let bestDelta: number | null = null;
      let earned: Earned | null = null;
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1].average, b = list[i].average;
        if (a === null || b === null) continue;
        const d = (hundredths(b) - hundredths(a)) / 100;
        if (bestDelta === null || d > bestDelta) bestDelta = d;
        if (!earned && hundredths(d) >= hundredths(delta)) earned = earnedFrom(list[i], c);
      }
      return { earned, progress: { current: Math.max(0, bestDelta ?? 0), target: delta, unit: 'points' } };
    },
  };
}
function hoursAward(key: string, name: string, rank: Rank, hours: number): AchievementDef {
  return {
    key, name, rank, category: 'study', family: 'hours', icon: 'Clock',
    description: `${hours} hour${hours === 1 ? '' : 's'} of completed study in total (timers and logged sessions; breaks and overlaps excluded).`,
    requirement: `${hours} h of study`,
    evaluate: (c) => ({ earned: studyEarned(c, dateReached(c.study, hours * 60, c.tz)), progress: { current: Math.floor(c.study.totalMinutes) / 60, target: hours, unit: 'h' } }),
  };
}
/** First day on which `n` different study days fall within `window` days (no streak required). */
function daysWithin(c: AchContext, n: number, window: number): { on: string | null; best: number } {
  const days = [...c.study.byDay.entries()].filter(([, m]) => m >= 1).map(([d]) => d).sort();
  let bestN = 0;
  for (let i = 0; i < days.length; i++) {
    let j = i;
    while (j >= 0 && days[j] > addDays(days[i], -window)) j--;
    const cnt = i - j;
    bestN = Math.max(bestN, cnt);
    if (cnt >= n) return { on: days[i], best: cnt };
  }
  return { on: null, best: bestN };
}
const onTime = (a: Assignment, tz: string) => a.status === 'done' && !!a.completed_at && !!a.due_date && todayIn(tz, Date.parse(a.completed_at)) <= a.due_date && !a.archived && !a.converted_to;
function onTimeAward(key: string, name: string, rank: Rank, n: number): AchievementDef {
  return {
    key, name, rank, category: 'productivity', family: 'ontime', icon: 'CheckCircle2',
    description: `Complete ${n} tasks or assessments on or before their due date.`,
    requirement: `${n} completed on time`,
    evaluate: (c) => {
      const done = c.assignments.filter((a) => onTime(a, c.tz)).map((a) => todayIn(c.tz, Date.parse(a.completed_at!))).sort();
      return { earned: done.length >= n ? studyEarned(c, done[n - 1], 'tasks') : null, progress: { current: done.length, target: n, unit: 'on time' } };
    },
  };
}
const subjectKey = (c: AchContext, id: string | null) => { if (!id) return null; const s = c.subjects.find((x) => x.id === id); return s ? (s.lineage_id ?? s.name.toLowerCase()) : null; };

/* ---------------------------------------------------------- definitions */

export const ACHIEVEMENTS: AchievementDef[] = [
  // Effort awards: average EFFORT grade (1–4) on an official report. Not GPA (corrected in 2.2.1).
  effortAward('effort_bronze', 'Bronze Effort', 'bronze', 3.6),
  effortAward('effort_silver', 'Silver Effort', 'silver', 3.8),
  effortAward('effort_gold', 'Gold Effort', 'gold', 4.0),
  // §20 Academic
  averageAward('honor_roll', 'Honor Roll', 'platinum', 6.0, 'honours'),
  averageAward('high_honors', 'High Honors', 'diamond', 6.5, 'honours'),
  averageAward('academic_excellence', 'Academic Excellence', 'diamond', 6.75, 'honours'),
  {
    key: 'perfect_report', name: 'Perfect Report', rank: 'legendary', category: 'academic', icon: 'Crown',
    description: 'Every subject on an official semester or annual report at grade 7.', requirement: 'All 7s on an official report',
    evaluate: (c) => {
      const list = officialSeq(c);
      return { earned: firstWhere(list, c, (p) => p.all7 && p.complete), progress: { current: list.some((p) => p.all7 && p.complete) ? 1 : 0, target: 1, unit: 'report' } };
    },
  },
  {
    key: 'consistent_excellence', name: 'Consistent Excellence', rank: 'diamond', category: 'academic', icon: 'Gem',
    description: 'An official average of 6.0 or higher on three official reports in a row.', requirement: '≥ 6.0 on 3 consecutive official reports',
    evaluate: (c) => {
      const list = officialSeq(c);
      let run = 0, bestRun = 0, earned: Earned | null = null;
      for (const p of list) {
        run = atLeast(p.average, 6) ? run + 1 : 0;
        bestRun = Math.max(bestRun, run);
        if (!earned && run >= 3) earned = earnedFrom(p, c);
      }
      return { earned, progress: { current: Math.min(3, bestRun), target: 3, unit: 'reports' } };
    },
  },
  improvement('academic_transformation', 'Academic Transformation', 'diamond', 1.0),
  improvement('comeback_student', 'Comeback Student', 'gold', 0.5),
  // §21 Study time
  hoursAward('first_steps', 'First Steps', 'bronze', 1),
  hoursAward('getting_serious', 'Getting Serious', 'bronze', 10),
  hoursAward('focused_student', 'Focused Student', 'silver', 25),
  hoursAward('dedicated_scholar', 'Dedicated Scholar', 'silver', 50),
  hoursAward('century_club', 'Century Club', 'gold', 100),
  hoursAward('study_master', 'Study Master', 'platinum', 250),
  hoursAward('relentless', 'Relentless', 'diamond', 500),
  hoursAward('road_to_excellence', 'Road to Excellence', 'diamond', 750),
  hoursAward('thousand_hour_club', 'Thousand Hour Club', 'legendary', 1000),
  // §22 Consistency (no daily streaks)
  {
    key: 'first_focus', name: 'First Focus', rank: 'bronze', category: 'consistency', icon: 'Sparkles',
    description: 'Complete your first study session.', requirement: '1 completed session',
    evaluate: (c) => ({ earned: studyEarned(c, c.study.merged.length ? todayIn(c.tz, c.study.merged[0].start) : null), progress: { current: c.study.merged.length ? 1 : 0, target: 1, unit: 'session' } }),
  },
  ...([['finding_routine', 'Finding a Routine', 'bronze', 5], ['consistency', 'Consistency', 'silver', 7]] as const).map(([key, name, rank, n]): AchievementDef => ({
    key, name, rank, category: 'consistency', family: 'routine', icon: 'CalendarCheck',
    description: `Study on ${n} different days within any two weeks. Missing a day never resets anything.`, requirement: `${n} study days within 14 days`,
    evaluate: (c) => { const r = daysWithin(c, n, 14); return { earned: studyEarned(c, r.on), progress: { current: Math.min(n, r.best), target: n, unit: 'days' } }; },
  })),
  {
    key: 'strong_habits', name: 'Strong Habits', rank: 'gold', category: 'consistency', family: 'routine', icon: 'CalendarHeart',
    description: 'Study on 30 different days in total — at your own pace.', requirement: '30 study days',
    evaluate: (c) => { const days = [...c.study.byDay.entries()].filter(([, m]) => m >= 1).map(([d]) => d).sort(); return { earned: studyEarned(c, days[29] ?? null), progress: { current: Math.min(30, days.length), target: 30, unit: 'days' } }; },
  },
  {
    key: 'balanced_scholar', name: 'Balanced Scholar', rank: 'silver', category: 'consistency', icon: 'Scale',
    description: 'Study four or more different subjects in the same week.', requirement: '4 subjects in one week',
    evaluate: (c) => {
      const weeks = new Map<string, Set<string>>();
      let earned: string | null = null, bestN = 0;
      for (const i of c.study.intervals) {
        const k = subjectKey(c, i.subject_id);
        if (!k) continue;
        const d = todayIn(c.tz, i.start), w = startOfWeek(d, true);
        const set = weeks.get(w) ?? new Set<string>();
        set.add(k); weeks.set(w, set);
        bestN = Math.max(bestN, set.size);
        if (!earned && set.size >= 4) earned = d;
      }
      return { earned: studyEarned(c, earned), progress: { current: Math.min(4, bestN), target: 4, unit: 'subjects' } };
    },
  },
  {
    key: 'revision_ready', name: 'Revision Ready', rank: 'gold', category: 'consistency', icon: 'BookOpenCheck',
    description: 'Study the subject of an exam for at least 3 hours in the two weeks before it.', requirement: '3 h on the exam’s subject in the 14 days before',
    evaluate: (c) => {
      let bestMin = 0, earned: string | null = null;
      for (const e of [...c.exams].sort((a, b) => a.date.localeCompare(b.date))) {
        const k = subjectKey(c, e.subject_id);
        if (!k) continue;
        let min = 0, reachedOn: string | null = null;
        for (const i of c.study.intervals) {
          const d = todayIn(c.tz, i.start);
          if (d >= e.date || d < addDays(e.date, -14) || (i.exam_id !== e.id && subjectKey(c, i.subject_id) !== k)) continue;
          min += (i.end - i.start) / 60000;
          if (!reachedOn && min >= 180) reachedOn = d;
        }
        bestMin = Math.max(bestMin, min);
        if (!earned && reachedOn) earned = reachedOn;
      }
      return { earned: studyEarned(c, earned), progress: { current: Math.min(3, Math.floor(bestMin) / 60), target: 3, unit: 'h' } };
    },
  },
  {
    key: 'subject_explorer', name: 'Subject Explorer', rank: 'bronze', category: 'consistency', icon: 'Compass',
    description: 'Study six different subjects.', requirement: '6 subjects studied',
    evaluate: (c) => {
      const seen = new Set<string>(); let earned: string | null = null;
      for (const i of c.study.intervals) { const k = subjectKey(c, i.subject_id); if (!k) continue; seen.add(k); if (!earned && seen.size >= 6) earned = todayIn(c.tz, i.start); }
      return { earned: studyEarned(c, earned), progress: { current: Math.min(6, seen.size), target: 6, unit: 'subjects' } };
    },
  },
  {
    key: 'personal_best', name: 'Personal Best', rank: 'silver', category: 'consistency', icon: 'Trophy',
    description: 'Study more in one week than in any earlier week (after at least three weeks of study).', requirement: 'A new best week',
    evaluate: (c) => {
      // Walk day by day so the date is the day the record was broken.
      const days = [...c.study.byDay.entries()].sort(([a], [b]) => a.localeCompare(b));
      let bestPrev = 0, earlier = 0, curWeek = '', cur = 0, earned: string | null = null;
      for (const [d, m] of days) {
        const w = startOfWeek(d, true);
        if (w !== curWeek) { if (curWeek) { bestPrev = Math.max(bestPrev, cur); if (cur >= 1) earlier++; } curWeek = w; cur = 0; }
        cur += m;
        if (!earned && earlier >= 3 && cur > bestPrev + 1e-9) earned = d;
      }
      return { earned: studyEarned(c, earned), progress: { current: Math.min(3, earlier + (curWeek ? 1 : 0)), target: 4, unit: 'weeks' } };
    },
  },
  // §23 Productivity
  onTimeAward('organized_student', 'Organized Student', 'silver', 10),
  onTimeAward('deadline_master', 'Deadline Master', 'gold', 50),
  {
    key: 'taking_initiative', name: 'Taking Initiative', rank: 'bronze', category: 'productivity', icon: 'Rocket',
    description: 'Complete five study sessions you planned yourself.', requirement: '5 self-planned sessions done',
    evaluate: (c) => {
      const done = c.sessions.filter((s) => s.status === 'completed' && s.source === 'manual').map((s) => s.start.slice(0, 10)).sort();
      return { earned: studyEarned(c, done[4] ?? null, 'sessions'), progress: { current: Math.min(5, done.length), target: 5, unit: 'sessions' } };
    },
  },
  {
    key: 'fresh_start', name: 'Fresh Start', rank: 'bronze', category: 'productivity', icon: 'Sunrise',
    description: 'Start a new semester in the app.', requirement: 'Start Semester 2 (or a new semester)',
    evaluate: (c) => {
      const starts = c.years.flatMap((y) => (y.semester_log ?? []).filter((e: any) => !e.undone_at).map((e) => ({ y, e }))).sort((a, b) => a.e.started_on.localeCompare(b.e.started_on));
      const f = starts[0];
      return { earned: f ? { on: f.e.started_on, source: `semester:${f.e.semester_id}`, year_id: f.y.id, period_id: f.e.semester_id } : null, progress: { current: starts.length ? 1 : 0, target: 1, unit: 'semester' } };
    },
  },
  {
    key: 'semester_complete', name: 'Semester Complete', rank: 'silver', category: 'productivity', icon: 'Flag',
    description: 'Record an official semester report.', requirement: 'An official semester report',
    evaluate: (c) => { const l = c.points.filter((p) => p.category === 'semester'); return { earned: l[0] ? earnedFrom(l[0], c) : null, progress: { current: Math.min(1, l.length), target: 1, unit: 'report' } }; },
  },
  {
    key: 'year_complete', name: 'Year Complete', rank: 'gold', category: 'productivity', icon: 'Medal',
    description: 'Complete a school year: an official annual report, or official reports for both semesters.', requirement: 'Annual report or both semester reports',
    evaluate: (c) => {
      const done = c.years.map((y) => {
        const mine = c.points.filter((p) => p.report.academic_year_id === y.id);
        const annual = mine.find((p) => p.category === 'annual');
        const s2 = mine.find((p) => p.report.report_type === 'semester2');
        return annual ?? (s2 && mine.some((p) => p.report.report_type === 'semester1') ? s2 : null);
      }).filter((p): p is ReportPoint => !!p).sort((a, b) => reportDate(a).localeCompare(reportDate(b)));
      return { earned: done[0] ? earnedFrom(done[0], c) : null, progress: { current: Math.min(1, done.length), target: 1, unit: 'year' } };
    },
  },
  {
    key: 'academic_journey', name: 'Academic Journey', rank: 'platinum', category: 'productivity', icon: 'Map',
    description: 'Official reports from three different school years.', requirement: 'Reports from 3 school years',
    evaluate: (c) => {
      const seen = new Map<string, ReportPoint>();
      for (const p of [...officialSeq(c), ...c.points.filter((x) => x.category === 'interim')].sort((a, b) => reportDate(a).localeCompare(reportDate(b)))) if (p.report.academic_year_id && !seen.has(p.report.academic_year_id)) seen.set(p.report.academic_year_id, p);
      const l = [...seen.values()].sort((a, b) => reportDate(a).localeCompare(reportDate(b)));
      return { earned: l[2] ? earnedFrom(l[2], c) : null, progress: { current: Math.min(3, l.length), target: 3, unit: 'years' } };
    },
  },
  {
    key: 'ready_for_exams', name: 'Ready for Exams', rank: 'gold', category: 'productivity', icon: 'ShieldCheck',
    description: 'For an examination season, study every exam’s subject at least once in the two weeks before it.', requirement: 'Prepare for every exam of a season',
    evaluate: (c) => {
      let bestShare = 0, earned: Earned | null = null;
      for (const s of c.periods.filter((p) => p.kind === 'exam_season' && p.status !== 'cancelled').sort((a, b) => a.start_date.localeCompare(b.start_date))) {
        const ex = c.exams.filter((e) => e.season_id === s.id && e.subject_id);
        if (!ex.length) continue;
        let ready = 0, last = '';
        for (const e of ex) {
          const k = subjectKey(c, e.subject_id);
          const hit = c.study.intervals.find((i) => { const d = todayIn(c.tz, i.start); return d < e.date && d >= addDays(e.date, -14) && (i.exam_id === e.id || subjectKey(c, i.subject_id) === k); });
          if (hit) { ready++; const d = todayIn(c.tz, hit.start); if (d > last) last = d; }
        }
        bestShare = Math.max(bestShare, ready / ex.length);
        if (!earned && ready === ex.length) earned = { on: last, source: `season:${s.id}`, year_id: s.academic_year_id, period_id: s.parent_id ?? null };
      }
      return { earned, progress: { current: Math.round(bestShare * 100), target: 100, unit: '%' } };
    },
  },
  {
    key: 'academic_historian', name: 'Academic Historian', rank: 'bronze', category: 'productivity', icon: 'Library',
    description: 'Add an official report from a previous school year.', requirement: 'A report in a past year',
    evaluate: (c) => {
      const past = c.points.filter((p) => p.year && p.year.status === 'archived' && p.category !== 'exam');
      return { earned: past[0] ? earnedFrom(past[0], c) : null, progress: { current: Math.min(1, past.length), target: 1, unit: 'report' } };
    },
  },
];

export const ACHIEVEMENT_BY_KEY = new Map(ACHIEVEMENTS.map((a) => [a.key, a]));
export const achievementId = (key: string) => `ach-${key}`;

export function evaluateAll(c: AchContext): Map<string, Evaluation> {
  const out = new Map<string, Evaluation>();
  for (const a of ACHIEVEMENTS) {
    try { out.set(a.key, a.evaluate(c)); } catch { out.set(a.key, { earned: null, progress: null }); }
  }
  return out;
}

/** Celebrate the highest new tier per family only ("higher tiers imply lower ones without multiple popups"). */
export function celebrationGroup<T extends { key: string }>(unseen: T[]): T[] {
  const byFamily = new Map<string, T>();
  const order = (k: string) => ACHIEVEMENTS.findIndex((a) => a.key === k);
  const rankIdx = (k: string) => RANKS.indexOf(ACHIEVEMENT_BY_KEY.get(k)?.rank ?? 'bronze');
  const singles: T[] = [];
  for (const u of unseen) {
    const f = ACHIEVEMENT_BY_KEY.get(u.key)?.family;
    if (!f) { singles.push(u); continue; }
    const cur = byFamily.get(f);
    if (!cur || rankIdx(u.key) > rankIdx(cur.key) || (rankIdx(u.key) === rankIdx(cur.key) && order(u.key) > order(cur.key))) byFamily.set(f, u);
  }
  return [...singles, ...byFamily.values()].sort((a, b) => order(a.key) - order(b.key));
}

export interface SyncDb {
  list(t: string): any[];
  create(t: string, row: Record<string, any>): any;
  update(t: string, id: string, patch: Record<string, any>): any;
}

/**
 * Bring the stored unlock history in line with the records. Idempotent. Returns what changed.
 * `historicalBefore`: unlocks dated before this day are flagged historical (shown as one grouped summary).
 */
export function syncAchievements(db: SyncDb, evals: Map<string, Evaluation>, opts: { now: string; historicalBefore: string }) {
  const stored = new Map<string, any>();
  for (const r of db.list('achievements')) { const cur = stored.get(r.key); if (!cur || r.earned_on < cur.earned_on) stored.set(r.key, r); }
  const created: string[] = [], revoked: string[] = [], restored: string[] = [];
  for (const [key, ev] of evals) {
    const row = stored.get(key);
    if (ev.earned && !row) {
      db.create('achievements', { id: achievementId(key), key, earned_on: ev.earned.on, source: ev.earned.source.slice(0, 120), year_id: ev.earned.year_id, period_id: ev.earned.period_id, academic_year_id: null, historical: ev.earned.on < opts.historicalBefore, seen: false });
      created.push(key);
    } else if (ev.earned && row?.revoked_at) {
      db.update('achievements', row.id, { revoked_at: null }); // original unlock date kept
      restored.push(key);
    } else if (!ev.earned && row && !row.revoked_at) {
      db.update('achievements', row.id, { revoked_at: opts.now });
      revoked.push(key);
    }
  }
  return { created, revoked, restored };
}

/* ------------------------------------------------------- context builder */

export interface AchData {
  reports: any[]; years: AcademicYear[]; periods: AcademicPeriod[]; subjects: Subject[]; assignments: Assignment[];
  sessions: StudySession[]; logs: any[]; exams: Exam[];
}
/** Build the evaluation context from plain records (used by the main process, the web build and the UI alike). */
export function buildContext(d: AchData, opts: { tz: string; now: number; table?: MypRow[] | null; semester?: { start_date: string; end_date: string } | null }): AchContext {
  const credits = (id: string | null) => d.subjects.find((s) => s.id === id)?.credits ?? 1;
  const points = reportPoints(d.reports, d.years, credits, opts.table ?? SCHOOL_MYP_TABLE);
  const study = studyStats(studyIntervals(d.logs, d.sessions, opts.tz), opts.tz, opts.now, opts.semester ?? null);
  return { points, study, tz: opts.tz, today: todayIn(opts.tz, opts.now), years: d.years, periods: d.periods, subjects: d.subjects, assignments: d.assignments, sessions: d.sessions, exams: d.exams };
}

/** Tables whose changes can change an achievement (sync is re-run after a change to any of them). */
export const ACHIEVEMENT_INPUTS = ['reports', 'academic_years', 'academic_periods', 'subjects', 'assignments', 'study_sessions', 'focus_logs', 'exams', 'settings'];

/** Recompute and store unlocks. Safe to call often; does nothing when nothing changed. */
export function runAchievementSync(db: SyncDb & { getSettings(): any }, now = Date.now()) {
  const s = db.getSettings();
  const tz = s.timezone && isValidTimeZone(s.timezone) ? s.timezone : systemTimeZone();
  const ctx = buildContext({ reports: db.list('reports'), years: db.list('academic_years'), periods: db.list('academic_periods'), subjects: db.list('subjects'), assignments: db.list('assignments'), sessions: db.list('study_sessions'), logs: db.list('focus_logs'), exams: db.list('exams') }, { tz, now, table: s.grading?.myp_table ?? null });
  return syncAchievements(db, evaluateAll(ctx), { now: new Date(now).toISOString(), historicalBefore: addDays(ctx.today, -14) });
}
