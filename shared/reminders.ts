import { isMeetingKind, type Assignment, type CalEvent, type Exam, type Reminder, type Settings, type StudySession } from './schema';
import { reminderOccurrences } from './records';
import { addDays, dueWall, isoWeekKey, timeToMinutes, toWall, todayIn, wallParts, wallToUtc, zonedToUtc, minutesToTime } from './dates';
import { expandRecurring } from './recurrence';

export interface ReminderCandidate {
  key: string;
  fireAt: number; // UTC ms (after quiet-hours adjustment)
  originalFireAt: number;
  title: string;
  body: string;
  refType: 'assignment' | 'exam' | 'event' | 'study_session' | 'reminder' | 'overdue' | 'daily' | 'weekly';
  refId: string | null;
  kind: string;
  /** When the underlying record was last created/changed (ms). Reminders due before this were never "missed". */
  since?: number;
}

export interface ReminderData {
  assignments: Assignment[];
  exams: Exam[];
  events: CalEvent[];
  sessions: StudySession[];
  reminders?: Reminder[];
  subjectName: (id: string | null) => string;
}

export function offsetLabel(min: number): string {
  if (min === 0) return 'at the deadline';
  if (min % 10080 === 0) return `${min / 10080} week${min === 10080 ? '' : 's'} before`;
  if (min % 1440 === 0) return `${min / 1440} day${min === 1440 ? '' : 's'} before`;
  if (min % 60 === 0) return `${min / 60} hour${min === 60 ? '' : 's'} before`;
  return `${min} minutes before`;
}
const leadText = (min: number) => (min === 0 ? 'now' : 'in ' + offsetLabel(min).replace(' before', ''));

export const PRESET_OFFSETS = [
  { label: '1 week before', value: 10080 },
  { label: '3 days before', value: 4320 },
  { label: '2 days before', value: 2880 },
  { label: '1 day before', value: 1440 },
  { label: '3 hours before', value: 180 },
  { label: '1 hour before', value: 60 },
  { label: '30 minutes before', value: 30 },
  { label: '10 minutes before', value: 10 },
  { label: '5 minutes before', value: 5 },
  { label: 'At the scheduled time', value: 0 },
];

export function offsetsForAssignment(a: Assignment, s: Settings): number[] {
  if (a.reminder_offsets) return a.reminder_offsets;
  const n = s.notifications;
  if (a.item_type === 'task') return n.task ?? [1440];
  if (a.classification === 'summative' || a.classification === 'formative') return a.format === 'project' || a.format === 'essay' || a.format === 'presentation' ? n.project : n.assessment;
  if (a.classification === 'learning') return n.homework;
  if (a.type === 'project' || a.type === 'essay' || a.type === 'presentation') return n.project;
  if (a.type === 'assessment' || a.type === 'test' || a.type === 'lab') return n.assessment;
  return n.homework;
}

/** True if the wall-clock time-of-day (minutes) lies inside quiet hours. Handles windows that cross midnight. */
export function inQuietHours(minuteOfDay: number, start: string, end: string): boolean {
  const s = timeToMinutes(start);
  const e = timeToMinutes(end);
  if (s === e) return false;
  return s < e ? minuteOfDay >= s && minuteOfDay < e : minuteOfDay >= s || minuteOfDay < e;
}

/** Move a fire time out of quiet hours to the end of the quiet window. */
export function adjustForQuietHours(fireAt: number, s: Settings, tz: string): number {
  const n = s.notifications;
  if (!n.quiet_enabled) return fireAt;
  const w = wallParts(fireAt, tz);
  const mod = w.h * 60 + w.min;
  if (!inQuietHours(mod, n.quiet_start, n.quiet_end)) return fireAt;
  const date = `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
  const endMin = timeToMinutes(n.quiet_end);
  const endDate = mod >= endMin ? addDays(date, 1) : date;
  return zonedToUtc(endDate, n.quiet_end, tz);
}

/** Every reminder whose original fire time lies in [fromMs, toMs]. Keys are stable, so a reminder fires at most once. */
export function buildReminders(data: ReminderData, s: Settings, tz: string, fromMs: number, toMs: number): ReminderCandidate[] {
  const out: ReminderCandidate[] = [];
  const ms = (iso: string | undefined) => (iso ? Date.parse(iso) || 0 : 0);
  const push = (c: Omit<ReminderCandidate, 'fireAt' | 'originalFireAt'> & { at: number }) => {
    if (c.at < fromMs || c.at > toMs) return;
    const { at, ...rest } = c;
    out.push({ ...rest, originalFireAt: at, fireAt: adjustForQuietHours(at, s, tz) });
  };

  // An assessment linked to an exam (e.g. from an exam timetable) is reminded once, through the exam, which carries the real time.
  const linkedToExam = new Set(data.exams.map((e) => e.assignment_id).filter(Boolean));
  for (const a of data.assignments) {
    if (a.archived || a.converted_to || a.status === 'done' || a.status === 'cancelled' || a.status === 'excused' || !a.due_date) continue;
    // A catch-up is timed by its start (it may be at lunch or after school); other items keep their existing timing.
    const dw = dueWall(a.due_date, a.due_time ?? ((a as any).catch_up ? (a as any).start_time : null));
    const due = wallToUtc(dw, tz);
    const subj = data.subjectName(a.subject_id);
    const cu = (a as any).catch_up ? 'Catch-up ' : '';
    for (const off of linkedToExam.has(a.id) ? [] : offsetsForAssignment(a, s)) {
      push({
        key: `asg:${a.id}:${dw}:${off}`,
        at: due - off * 60000,
        title: `${cu}${a.classification === 'summative' ? 'Summative: ' : a.classification === 'formative' ? 'Formative: ' : ''}${a.title} ${a.format === 'test' || a.type === 'test' ? 'is' : 'is due'} ${leadText(off)}`,
        body: `${subj ? subj + ' · ' : ''}${typeLabel(a.type)} due ${a.due_date}${a.due_time ? ' at ' + a.due_time : ''}`,
        refType: 'assignment',
        refId: a.id,
        kind: a.item_type === 'task' ? 'task' : a.classification === 'summative' ? 'summative' : a.classification === 'formative' ? 'formative' : a.classification === 'learning' ? 'learning' : a.type === 'homework' ? 'homework' : a.type === 'project' ? 'project' : 'assessment',
        since: ms(a.updated_at),
      });
    }
    if (a.custom_reminder_at) {
      push({
        key: `asg:${a.id}:custom:${a.custom_reminder_at}`,
        at: wallToUtc(a.custom_reminder_at, tz),
        title: `Reminder: ${a.title}`,
        body: `${subj ? subj + ' · ' : ''}due ${a.due_date}${a.due_time ? ' at ' + a.due_time : ''}`,
        refType: 'assignment',
        refId: a.id,
        kind: 'custom',
        since: ms(a.updated_at),
      });
    }
  }

  for (const e of data.exams) {
    const w = `${e.date}T${e.time || '08:00'}`;
    const at0 = wallToUtc(w, tz);
    for (const off of s.notifications.exam) {
      push({
        key: `exam:${e.id}:${w}:${off}`,
        at: at0 - off * 60000,
        title: `Exam ${leadText(off)}: ${e.title}`,
        body: `${data.subjectName(e.subject_id)} · ${e.date}${e.time ? ' ' + e.time : ''}${e.location ? ' · ' + e.location : ''}`,
        refType: 'exam',
        refId: e.id,
        kind: 'exam',
        since: ms(e.updated_at),
      });
    }
  }

  const fromWall = toWall(fromMs - 0, tz);
  const toWallS = toWall(toMs + 60 * 24 * 60 * 60000, tz); // look ahead so long offsets are found
  for (const ev of expandRecurring(data.events.filter((x) => !x.all_day && !x.converted_to && x.status !== 'cancelled'), fromWall, toWallS)) {
    const at0 = wallToUtc(ev.start, tz);
    const meeting = isMeetingKind(ev.kind);
    for (const off of ev.reminder_offsets ?? (meeting ? s.notifications.meeting ?? [60, 30, 10] : s.notifications.event)) {
      push({
        key: `event:${ev.id}:${ev.start}:${off}`,
        at: at0 - off * 60000,
        title: `${ev.title} starts ${leadText(off)}`,
        body: `${ev.start.slice(11)}${ev.location ? ' · ' + ev.location : ''}`,
        refType: 'event',
        refId: ev.occurrence_of,
        kind: meeting ? 'meeting' : 'event',
        since: ms(ev.updated_at),
      });
    }
  }

  for (const ss of expandRecurring(data.sessions.filter((x) => x.status === 'planned'), fromWall, toWallS)) {
    const at0 = wallToUtc(ss.start, tz);
    for (const off of s.notifications.study_session) {
      push({
        key: `study:${ss.id}:${ss.start}:${off}`,
        at: at0 - off * 60000,
        title: `Study session ${leadText(off)}: ${ss.title}`,
        body: `${ss.start.slice(11)}–${ss.end.slice(11)}${ss.reason ? ' · ' + ss.reason : ''}`,
        refType: 'study_session',
        refId: ss.occurrence_of,
        kind: 'study_session',
        since: ms(ss.updated_at),
      });
    }
  }

  const fromDate = todayIn(tz, fromMs);
  const toDate = todayIn(tz, toMs);
  for (const r of data.reminders ?? []) {
    if (r.converted_to || r.status !== 'active') continue;
    for (const w of reminderOccurrences(r, fromDate, toDate)) {
      push({ key: `rem:${r.id}:${w}`, at: wallToUtc(w, tz), title: r.title, body: r.notes ? r.notes.slice(0, 200) : `Reminder · ${w.slice(11)}`, refType: 'reminder', refId: r.id, kind: 'reminder', since: ms(r.updated_at) });
    }
  }

  // Daily / overdue / weekly digests — generated for the days inside the window.
  const n = s.notifications;
  const firstDay = todayIn(tz, fromMs);
  const lastDay = todayIn(tz, toMs);
  for (let d = firstDay, i = 0; d <= lastDay && i < 30; d = addDays(d, 1), i++) {
    const open = (a: Assignment) => !a.archived && !a.converted_to && a.status !== 'done' && a.status !== 'cancelled' && a.status !== 'excused';
    const dueToday = data.assignments.filter((a) => open(a) && a.due_date === d);
    const overdue = data.assignments.filter((a) => open(a) && a.due_date && a.due_date < d);
    if (n.daily_enabled) {
      push({
        key: `daily:${d}`,
        at: zonedToUtc(d, n.daily_time, tz),
        title: 'Today’s priorities',
        body: dueToday.length || overdue.length
          ? `${dueToday.length} due today${overdue.length ? `, ${overdue.length} overdue` : ''}. Open MYP Student Hub to plan your day.`
          : 'Nothing due today. A good day to get ahead or revise.',
        refType: 'daily',
        refId: null,
        kind: 'daily',
      });
    }
    if (n.overdue_enabled && overdue.length) {
      push({
        key: `overdue:${d}`,
        at: zonedToUtc(d, n.overdue_time, tz),
        title: `${overdue.length} overdue item${overdue.length === 1 ? '' : 's'}`,
        body: overdue.slice(0, 3).map((a) => a.title).join(', ') + (overdue.length > 3 ? '…' : ''),
        refType: 'overdue',
        refId: null,
        kind: 'overdue',
      });
    }
    if (n.weekly_enabled && new Date(d + 'T00:00:00Z').getUTCDay() === n.weekly_day) {
      push({
        key: `weekly:${isoWeekKey(addDays(d, 1))}`,
        at: zonedToUtc(d, n.weekly_time, tz),
        title: 'Plan your week',
        body: 'Review upcoming deadlines and generate a study plan for the week ahead.',
        refType: 'weekly',
        refId: null,
        kind: 'weekly',
      });
    }
  }
  return out.sort((a, b) => a.fireAt - b.fireAt);
}

export interface LogEntry {
  status: 'fired' | 'missed' | 'snoozed' | 'dismissed' | 'silent';
  snooze_until: number | null;
}

export const GRACE_MS = 15 * 60000;

/**
 * Decide what to do with candidates at `now`.
 *  - fire: due now (within the grace window) and not handled before
 *  - missed: due long ago while the app wasn't running → shown in a catch-up summary instead of a burst of notifications
 *  - stale: reminder time was already in the past when the record was created/edited → recorded silently
 *  - resnooze: snoozed reminders whose snooze has ended
 */
export function evaluateReminders(now: number, candidates: ReminderCandidate[], log: Map<string, LogEntry>) {
  const fire: ReminderCandidate[] = [];
  const missed: ReminderCandidate[] = [];
  const stale: ReminderCandidate[] = [];
  for (const c of candidates) {
    if (c.fireAt > now) continue;
    const entry = log.get(c.key);
    if (entry) continue;
    if (now - c.fireAt <= GRACE_MS) fire.push(c);
    // Reminder time had already passed when the record was created or edited: nothing was missed.
    else if (c.since !== undefined && c.fireAt < c.since) stale.push(c);
    else missed.push(c);
  }
  const resnooze: string[] = [];
  for (const [key, e] of log) if (e.status === 'snoozed' && e.snooze_until !== null && e.snooze_until <= now) resnooze.push(key);
  return { fire, missed, stale, resnooze };
}

export function isPaused(s: Settings, now: number): boolean {
  if (!s.notifications.enabled) return true;
  const p = s.notifications.paused_until;
  return !!p && Date.parse(p) > now;
}

export function typeLabel(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1).replace('_', ' ');
}

export { minutesToTime };

/** Notification category used for per-category sounds (Settings → Notifications). */
export const SOUND_CATEGORIES = ['assessment', 'assignment', 'task', 'meeting', 'event', 'reminder', 'study', 'lesson'] as const;
export function soundCategory(kind: string): (typeof SOUND_CATEGORIES)[number] | null {
  if (kind === 'summative' || kind === 'formative' || kind === 'assessment' || kind === 'exam') return 'assessment';
  if (kind === 'learning' || kind === 'homework' || kind === 'project' || kind === 'custom') return 'assignment';
  if (kind === 'task' || kind === 'meeting' || kind === 'event' || kind === 'reminder' || kind === 'lesson') return kind;
  if (kind === 'study_session') return 'study';
  return null;
}
