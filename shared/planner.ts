import type { Assignment, CalEvent, Exam, Settings, StudySession } from './schema';
import { addDays, diffDays, minutesToWall, relativeDay, timeToMinutes, wallMinutes, weekday, humanDuration } from './dates';
import { expandRecurring } from './recurrence';
import { unavailable } from './blocks';
import type { TimeBlock, Timetable, WeekSchedule } from './schema';

export interface PlanBlock {
  title: string;
  subject_id: string | null;
  assignment_id: string | null;
  exam_id: string | null;
  start: string;
  end: string;
  reason: string;
}
export interface Unscheduled {
  title: string;
  ref: { type: 'assignment' | 'exam'; id: string };
  minutesShort: number;
  reason: string;
}
export interface PlanResult {
  blocks: PlanBlock[];
  unscheduled: Unscheduled[];
  /** Existing auto-generated sessions that applying this plan would cancel (never deleted). */
  toCancel: StudySession[];
  priorities: { title: string; score: number; why: string }[];
}

export interface PlanInput {
  now: string; // wall time
  assignments: Assignment[];
  exams: Exam[];
  sessions: StudySession[];
  events: CalEvent[];
  study: Settings['study'];
  horizonDays?: number;
  replaceAuto?: boolean;
  subjectName?: (id: string | null) => string;
  /* 2.1.0 availability: the plan avoids these as well as events and sessions (all optional). */
  avail?: { wake: string; bed: string; blocks?: TimeBlock[]; timetables?: Timetable[]; schedule?: WeekSchedule | null };
}

interface Interval {
  s: number;
  e: number;
}

const PRIORITY_WEIGHT: Record<string, number> = { low: 0.8, medium: 1, high: 1.35, urgent: 1.8 };
const MIN_CHUNK = 15;

/** Free study intervals per day, after removing busy events and existing sessions. Wall minutes. */
export function freeIntervals(input: Pick<PlanInput, 'now' | 'study' | 'events' | 'sessions'> & Partial<Pick<PlanInput, 'avail' | 'exams'>>, fromDate: string, days: number, keep: StudySession[]) {
  const nowM = wallMinutes(input.now);
  const startWall = `${fromDate}T00:00`;
  const endWall = `${addDays(fromDate, days)}T00:00`;
  const busy: Interval[] = [
    ...expandRecurring(input.events.filter((e) => !e.all_day), startWall, endWall).map((e) => ({ s: wallMinutes(e.start), e: wallMinutes(e.end) })),
    ...expandRecurring(keep.filter((x) => x.status !== 'cancelled'), startWall, endWall).map((x) => ({ s: wallMinutes(x.start), e: wallMinutes(x.end) })),
  ];
  const result: { date: string; intervals: Interval[]; usedByKept: number }[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(fromDate, i);
    const wd = weekday(date);
    const dayStart = wallMinutes(`${date}T00:00`);
    const usedByKept = expandRecurring(keep.filter((x) => x.status === 'planned' || x.status === 'completed'), `${date}T00:00`, `${addDays(date, 1)}T00:00`).reduce(
      (s, x) => s + (wallMinutes(x.end) - wallMinutes(x.start)),
      0,
    );
    if (!input.study.days.includes(wd)) {
      result.push({ date, intervals: [], usedByKept });
      continue;
    }
    const windows = input.study.windows[String(wd)]?.length ? input.study.windows[String(wd)] : [input.study.default_window];
    let ivs: Interval[] = windows
      .map((w) => ({ s: dayStart + timeToMinutes(w.start), e: dayStart + timeToMinutes(w.end) }))
      .map((iv) => ({ s: Math.max(iv.s, Math.ceil(nowM / 5) * 5), e: iv.e }))
      .filter((iv) => iv.e - iv.s >= MIN_CHUNK);
    for (const b of busy) ivs = subtract(ivs, b);
    // Not before wake-up or after bedtime, not during school, exams or busy/personal time blocks.
    if (input.avail) for (const u of unavailable(date, { ...input.avail, events: input.events, exams: input.exams ?? [] })) ivs = subtract(ivs, { s: dayStart + u.start, e: dayStart + u.end });
    result.push({ date, intervals: ivs.filter((iv) => iv.e - iv.s >= MIN_CHUNK), usedByKept });
  }
  return result;
}

function subtract(ivs: Interval[], b: Interval): Interval[] {
  const out: Interval[] = [];
  for (const iv of ivs) {
    if (b.e <= iv.s || b.s >= iv.e) out.push(iv);
    else {
      if (b.s > iv.s) out.push({ s: iv.s, e: b.s });
      if (b.e < iv.e) out.push({ s: b.e, e: iv.e });
    }
  }
  return out;
}

interface WorkItem {
  key: string;
  title: string;
  subject_id: string | null;
  assignment_id: string | null;
  exam_id: string | null;
  remaining: number;
  deadline: number; // wall minutes; work must end by this
  availableFrom: number;
  weight: number;
  baseReason: string;
  overdue: boolean;
}

/**
 * Deterministic study planner.
 * 1. Builds work items: unfinished assignments (remaining = estimate − logged − already planned) and exam revision targets.
 * 2. Finds free time inside the student's study windows, excluding events and sessions that already exist.
 * 3. Day by day, repeatedly gives the next block to the item under most deadline pressure
 *    (remaining work ÷ study capacity left before its deadline, × priority weight). Overdue work goes first,
 *    and any item with less slack than one block is scheduled first (earliest deadline first) so it stays feasible.
 *    At most two blocks per item per day unless the deadline makes it unavoidable, which spreads workload.
 * Nothing is deleted: superseded auto-plan sessions are returned in `toCancel` for the student to confirm.
 */
export function generatePlan(input: PlanInput): PlanResult {
  const horizon = input.horizonDays ?? 14;
  const today = input.now.slice(0, 10);
  const nowM = wallMinutes(input.now);
  const name = input.subjectName ?? (() => '');
  const toCancel = input.replaceAuto
    ? input.sessions.filter((s) => s.source === 'planner' && s.status === 'planned' && wallMinutes(s.start) >= nowM)
    : [];
  const cancelIds = new Set(toCancel.map((s) => s.id));
  const keep = input.sessions.filter((s) => !cancelIds.has(s.id));
  const futurePlanned = (pred: (s: StudySession) => boolean) =>
    keep.filter((s) => s.status === 'planned' && wallMinutes(s.end) > nowM && pred(s)).reduce((t, s) => t + wallMinutes(s.end) - wallMinutes(s.start), 0);

  const days = freeIntervals(input, today, horizon, keep);
  const horizonEnd = wallMinutes(`${addDays(today, horizon)}T00:00`);

  const items: WorkItem[] = [];
  for (const a of input.assignments) {
    if (a.archived || a.status === 'done' || !a.due_date) continue;
    const planned = futurePlanned((s) => s.assignment_id === a.id);
    const remaining = Math.max(0, a.estimated_minutes - a.actual_minutes - planned);
    if (remaining <= 0) continue;
    // Without a due time, aim to finish the day before (work is usually handed in at the start of class).
    const deadlineWall = a.due_time ? `${a.due_date}T${a.due_time}` : `${a.due_date}T00:00`;
    let deadline = wallMinutes(deadlineWall);
    const overdue = deadline <= nowM;
    if (overdue) deadline = horizonEnd;
    const subj = name(a.subject_id);
    items.push({
      key: 'a:' + a.id,
      title: a.title,
      subject_id: a.subject_id,
      assignment_id: a.id,
      exam_id: null,
      remaining,
      deadline: Math.min(deadline, horizonEnd),
      availableFrom: nowM,
      weight: (PRIORITY_WEIGHT[a.priority] ?? 1) * (overdue ? 3 : 1),
      baseReason: overdue
        ? `Overdue since ${a.due_date} — scheduled first`
        : `${cap(a.priority)} priority${subj ? ' ' + subj : ''} ${a.type}, due ${relativeDay(a.due_date, today)}${a.due_time ? ' at ' + a.due_time : ''}`,
      overdue,
    });
  }
  for (const e of input.exams) {
    if (e.date < today) continue;
    const done = keep.filter((s) => s.exam_id === e.id && (s.status === 'completed' || s.status === 'planned')).reduce((t, s) => t + (s.status === 'completed' ? s.actual_minutes || wallMinutes(s.end) - wallMinutes(s.start) : wallMinutes(s.end) - wallMinutes(s.start)), 0);
    const remaining = Math.max(0, e.revision_minutes_goal - done);
    if (remaining <= 0) continue;
    const examStart = wallMinutes(`${e.date}T${e.time || '08:00'}`);
    const from = wallMinutes(`${addDays(e.date, -input.study.exam_revision_days)}T00:00`);
    const openTopics = e.topics.filter((t) => !t.done).length;
    items.push({
      key: 'e:' + e.id,
      title: `Revise: ${e.title}`,
      subject_id: e.subject_id,
      assignment_id: null,
      exam_id: e.id,
      remaining,
      deadline: Math.min(examStart, horizonEnd),
      availableFrom: Math.max(from, nowM),
      weight: 1.25,
      baseReason: `Exam ${relativeDay(e.date, today)} (${e.date})${openTopics ? ` · ${openTopics} topic${openTopics === 1 ? '' : 's'} still open` : ''}`,
      overdue: false,
    });
  }

  const cap_ = input.study.max_daily_minutes;
  const dayCapacity = days.map((d) => Math.max(0, Math.min(cap_ - d.usedByKept, d.intervals.reduce((s, iv) => s + iv.e - iv.s, 0))));
  const usedByPlan = days.map(() => 0);
  const capacityBetween = (fromM: number, toM: number, startIdx: number) => {
    let total = 0;
    for (let i = startIdx; i < days.length; i++) {
      const dStart = wallMinutes(`${days[i].date}T00:00`);
      if (dStart >= toM) break;
      const usable = days[i].intervals.reduce((s, iv) => s + Math.max(0, Math.min(iv.e, toM) - Math.max(iv.s, fromM)), 0);
      total += Math.max(0, Math.min(usable, dayCapacity[i] - usedByPlan[i]));
    }
    return total;
  };
  const score = (it: WorkItem, dayIdx: number) => {
    const cap2 = capacityBetween(it.availableFrom, it.deadline, dayIdx);
    const pressure = it.remaining / Math.max(cap2, 1);
    // Work that will not fit unless scheduled now jumps the queue regardless of priority.
    return pressure * it.weight + (pressure >= 0.9 ? 5 : 0) + (it.overdue ? 10 : 0);
  };

  const priorities = items
    .map((it) => ({ title: it.title, score: Math.round(score(it, 0) * 100) / 100, why: `${it.baseReason}; ${humanDuration(it.remaining)} left` }))
    .sort((a, b) => b.score - a.score);

  const blocks: PlanBlock[] = [];
  const brk = input.study.break_minutes;
  for (let di = 0; di < days.length; di++) {
    const day = days[di];
    let budget = dayCapacity[di];
    const ivs = day.intervals.map((iv) => ({ ...iv }));
    const perItem = new Map<string, number>();
    for (let guard = 0; guard < 50 && budget >= MIN_CHUNK; guard++) {
      // "Critical" items have less slack than one block: if anything else took this slot they would miss their
      // deadline. They go first, earliest deadline first; everything else is ordered by pressure score.
      const candidates = items
        .filter((it) => it.remaining > 0)
        .map((it) => {
          const slack = capacityBetween(it.availableFrom, it.deadline, di) - it.remaining;
          return { it, sc: score(it, di), critical: it.availableFrom <= wallMinutes(`${day.date}T23:59`) && slack < input.study.session_minutes };
        })
        .filter(({ it, sc, critical }) => critical || (perItem.get(it.key) ?? 0) < (sc >= 1 ? 6 : 2))
        .sort((a, b) => (a.critical !== b.critical ? (a.critical ? -1 : 1) : a.critical ? a.it.deadline - b.it.deadline : b.sc - a.sc));
      let placed = false;
      for (const { it } of candidates) {
        const want = Math.min(input.study.session_minutes, it.remaining, budget);
        if (want < Math.min(MIN_CHUNK, it.remaining)) continue;
        const slot = ivs.find((iv) => {
          const s = Math.max(iv.s, it.availableFrom);
          return Math.min(iv.e, it.deadline) - s >= Math.min(want, Math.max(MIN_CHUNK, Math.min(want, it.remaining)));
        });
        if (!slot) continue;
        const s = Math.max(slot.s, it.availableFrom);
        const len = Math.min(want, Math.min(slot.e, it.deadline) - s);
        if (len < Math.min(MIN_CHUNK, it.remaining)) continue;
        blocks.push({
          title: it.title,
          subject_id: it.subject_id,
          assignment_id: it.assignment_id,
          exam_id: it.exam_id,
          start: minutesToWall(s),
          end: minutesToWall(s + len),
          reason: `${it.baseReason}; ${humanDuration(it.remaining)} of work left before this block`,
        });
        it.remaining -= len;
        budget -= len;
        usedByPlan[di] += len;
        perItem.set(it.key, (perItem.get(it.key) ?? 0) + 1);
        slot.s = s + len + brk;
        if (slot.e - slot.s < MIN_CHUNK) ivs.splice(ivs.indexOf(slot), 1);
        placed = true;
        break;
      }
      if (!placed) break;
    }
  }

  const unscheduled: Unscheduled[] = items
    .filter((it) => it.remaining > 0)
    .map((it) => ({
      title: it.title,
      ref: it.assignment_id ? { type: 'assignment' as const, id: it.assignment_id } : { type: 'exam' as const, id: it.exam_id! },
      minutesShort: it.remaining,
      reason:
        it.deadline >= horizonEnd && !it.overdue
          ? `${humanDuration(it.remaining)} remains beyond the ${horizon}-day planning window`
          : `Not enough free study time before the deadline (${humanDuration(it.remaining)} short). Add study hours, raise the daily limit, or revisit the estimate.`,
    }));

  return { blocks: blocks.sort((a, b) => a.start.localeCompare(b.start)), unscheduled, toCancel, priorities };
}

export interface Timed {
  id: string;
  title: string;
  start: string;
  end: string;
}
/** All overlapping pairs among timed items (wall times). */
export function findConflicts(items: Timed[]): [Timed, Timed][] {
  const sorted = [...items].sort((a, b) => a.start.localeCompare(b.start));
  const out: [Timed, Timed][] = [];
  for (let i = 0; i < sorted.length; i++) {
    const ei = wallMinutes(sorted[i].end);
    for (let j = i + 1; j < sorted.length; j++) {
      if (wallMinutes(sorted[j].start) >= ei) break;
      out.push([sorted[i], sorted[j]]);
    }
  }
  return out;
}

/** Planned sessions whose end time has passed. */
export function missedSessions(sessions: StudySession[], now: string) {
  const n = wallMinutes(now);
  return sessions.filter((s) => s.status === 'planned' && s.recurrence === 'none' && wallMinutes(s.end) < n);
}

/** Planned sessions linked to an assignment but scheduled after its (possibly changed) deadline. */
export function sessionsAfterDeadline(sessions: StudySession[], assignments: Assignment[]) {
  const byId = new Map(assignments.map((a) => [a.id, a]));
  return sessions.filter((s) => {
    if (s.status !== 'planned' || !s.assignment_id) return false;
    const a = byId.get(s.assignment_id);
    if (!a || !a.due_date) return false;
    return s.start > `${a.due_date}T${a.due_time || '23:59'}`;
  });
}

/** The next free slot of `minutes` length starting at or after `from`. */
export function suggestSlot(input: Pick<PlanInput, 'now' | 'study' | 'events' | 'sessions'> & Partial<Pick<PlanInput, 'avail' | 'exams'>>, minutes: number, excludeId?: string, days = 14): { start: string; end: string } | null {
  const today = input.now.slice(0, 10);
  const keep = input.sessions.filter((s) => s.id !== excludeId && s.status !== 'cancelled');
  for (const d of freeIntervals(input, today, days, keep)) {
    const iv = d.intervals.find((x) => x.e - x.s >= minutes);
    if (iv) return { start: minutesToWall(iv.s), end: minutesToWall(iv.s + minutes) };
  }
  return null;
}

/** Workload (estimated minutes still to do) by due date for the next `days` days. */
export function workloadByDay(assignments: Assignment[], today: string, days: number) {
  const out: { date: string; minutes: number; count: number }[] = [];
  for (let i = 0; i < days; i++) out.push({ date: addDays(today, i), minutes: 0, count: 0 });
  for (const a of assignments) {
    if (a.archived || a.status === 'done' || !a.due_date) continue;
    const idx = diffDays(a.due_date, today);
    if (idx < 0 || idx >= days) continue;
    out[idx].minutes += Math.max(0, a.estimated_minutes - a.actual_minutes);
    out[idx].count++;
  }
  return out;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
