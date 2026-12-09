import { isMeetingKind } from './schema';
import type { Timetable, TimetableCell, Assignment, CalEvent, Subject, WeekSchedule } from './schema';
import { addDays, diffDays, startOfWeek, timeToMinutes, weekday, minutesToTime } from './dates';

export interface Lesson {
  timetable_id: string;
  col: number;
  row: number;
  slot: string;
  label: string;
  rowLabel: string;
  kind: TimetableCell['kind'];
  subject_id: string | null;
  teacher: string;
  room: string;
  class_code: string;
  start: string | null;
  end: string | null;
}

export const slotKey = (ttId: string, col: number, row: number) => `${ttId}:${col}:${row}`;

/** Holidays / planning days (all-day events of those kinds) cancel lessons on their dates. */
export function isNoSchoolDay(date: string, events: Pick<CalEvent, 'kind' | 'start' | 'end'>[]) {
  return events.some((e) => (e.kind === 'holiday' || e.kind === 'planning_day') && e.start.slice(0, 10) <= date && date <= e.end.slice(0, 10));
}

/** Calendar events relevant to the timetable. 2.2.0 exam seasons arrive as pseudo events (see shared/examseason.ts)
 * with `pause_rotation` when the Week A/B rotation is interrupted during the season. */
export type DayEvents = (Pick<CalEvent, 'kind' | 'start' | 'end'> & { exam_display?: CalEvent['exam_display']; pause_rotation?: boolean })[];

export const pausedDay = (date: string, events: DayEvents) => events.some((e) => e.pause_rotation && e.start.slice(0, 10) <= date && date <= e.end.slice(0, 10));

/** 2.1.0: an examination session set to replace lessons covers this date (the A/B timetable itself is untouched). */
export function examReplacesLessons(date: string, events: DayEvents): boolean {
  return events.some((e) => e.kind === 'exam_session' && e.exam_display === 'instead' && e.start.slice(0, 10) <= date && date <= e.end.slice(0, 10));
}

/** A week (Monday date) with at least one weekday that is not a holiday / planning day. */
export function isSchoolWeek(monday: string, events: DayEvents) {
  for (let i = 0; i < 5; i++) if (!isNoSchoolDay(addDays(monday, i), events) && !pausedDay(addDays(monday, i), events)) return true;
  return false;
}

/** A week whose weekdays are all inside an exam season that interrupts the rotation. */
export function pausedWeek(monday: string, events: DayEvents) {
  for (let i = 0; i < 5; i++) if (!pausedDay(addDays(monday, i), events)) return false;
  return true;
}

/**
 * Week letter ('A' | 'B') of the year's rotation on a date, or null when the year uses one timetable every week.
 * Counting starts at the reference Monday (or the latest "from this week on" correction before the date) and
 * alternates each week. With holidays = 'pause', weeks without any school day don't advance the rotation.
 * A correction with scope 'only' sets one week without affecting the following weeks.
 * Calendar week numbers (odd/even) are never used.
 */
export function weekLetterFor(schedule: WeekSchedule | null | undefined, date: string, events: DayEvents = []): 'A' | 'B' | null {
  if (!schedule || schedule.mode !== 'ab') return null;
  const monday = startOfWeek(date, true);
  const norm = (o: { week_start: string }) => startOfWeek(o.week_start, true);
  const only = schedule.overrides.filter((o) => o.scope === 'only' && norm(o) === monday).pop();
  if (only) return only.week;
  const anchors = [
    ...(schedule.reference_monday ? [{ monday: startOfWeek(schedule.reference_monday, true), week: schedule.reference_week }] : []),
    ...schedule.overrides.filter((o) => o.scope !== 'only').map((o) => ({ monday: norm(o), week: o.week })),
  ];
  if (!anchors.length) return schedule.reference_week;
  // Latest anchor at or before this week; for dates before every anchor, count back from the earliest one.
  const sorted = anchors.sort((a, b) => a.monday.localeCompare(b.monday));
  const before = sorted.filter((a) => a.monday <= monday);
  const anchor = before.length ? before[before.length - 1] : sorted[0];
  let n: number;
  if (schedule.holidays === 'continue') {
    n = Math.round(diffDays(monday, anchor.monday) / 7);
    // Exam seasons set to interrupt the rotation still pause it (holidays keep counting in this mode).
    if (events.some((e) => e.pause_rotation)) {
      const [from, to, sign] = monday >= anchor.monday ? [addDays(anchor.monday, 7), monday, -1] : [monday, addDays(anchor.monday, -7), 1];
      for (let w = from, guard = 0; w <= to && guard < 520; w = addDays(w, 7), guard++) if (pausedWeek(w, events)) n += sign;
    }
  }
  else {
    n = 0;
    const forward = monday >= anchor.monday;
    let w = anchor.monday;
    for (let guard = 0; w !== monday && guard < 520; guard++) {
      // Moving forward, a week counts when it is a school week; moving back, the week we leave counts.
      if (forward) { w = addDays(w, 7); if (isSchoolWeek(w, events)) n++; }
      else { if (isSchoolWeek(w, events)) n--; w = addDays(w, -7); }
    }
  }
  const flip = ((n % 2) + 2) % 2 === 1;
  return flip ? (anchor.week === 'A' ? 'B' : 'A') : anchor.week;
}

/**
 * Which timetable applies on a date. Exam / temporary / special versions win over the regular one inside their date
 * range. With an A/B rotation only timetables for that week (or tagged "every week") qualify, preferring the one
 * tagged for the week; with a single-week year, "every week" is preferred, then A, then B.
 */
export function timetableForDate(tts: Timetable[], date: string, schedule?: WeekSchedule | null, events: DayEvents = []): Timetable | null {
  const letter = weekLetterFor(schedule, date, events);
  const ok = tts.filter((t) => t.active && t.confirmed !== false && (!t.valid_from || t.valid_from <= date) && (!t.valid_to || date <= t.valid_to) && (letter === null || !t.week || t.week === letter));
  const special = (t: Timetable) => (t.kind === 'regular' ? 0 : 1);
  const weekRank = (t: Timetable) => (letter ? (t.week === letter ? 2 : 1) : !t.week ? 2 : t.week === 'A' ? 1 : 0);
  return ok.sort((a, b) => special(b) - special(a) || weekRank(b) - weekRank(a) || (b.valid_from ?? '').localeCompare(a.valid_from ?? '') || (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))[0] ?? null;
}

const WD_NAMES: [RegExp, number][] = [
  [/^(mon|lun)/, 1], [/^(tue|mar)/, 2], [/^(wed|mi[eé])/, 3], [/^(thu|jue)/, 4], [/^(fri|vie)/, 5], [/^(sat|s[aá]b)/, 6], [/^(sun|dom)/, 0],
];
const norm = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/**
 * What each column of a timetable means: its weekday (from the column heading when it names a day, otherwise the
 * saved rotation) and, for a document holding both weeks, which week it belongs to.
 *
 * 2.1.0 fix: before, a single-week timetable (5 columns, e.g. "Monday B … Friday B") saved with the
 * "both weeks in one document" rotation was split in half (2 + 2 columns), which put Wednesday's lessons on Monday,
 * Thursday's on Tuesday, Monday/Tuesday a week later and Friday nowhere. Headings now win, and a timetable only
 * counts as holding two weeks when it really has two sets of weekdays.
 */
export function columnInfo(tt: Pick<Timetable, 'columns' | 'rotation' | 'week'>): { weekday: number | null; half: 'A' | 'B' | null }[] {
  const r = tt.rotation;
  const n = tt.columns.length;
  const parsed = tt.columns.map((c) => {
    const t = norm(c);
    const wd = WD_NAMES.find(([re]) => re.test(t))?.[1] ?? null;
    const m = t.match(/(?:^|[\s\-–(])(?:week\s*|semana\s*)?([ab])\)?$/);
    return { wd, letter: m ? (m[1].toUpperCase() as 'A' | 'B') : null };
  });
  const named = parsed.filter((p) => p.wd !== null).length;
  // Two weeks in one document: both letters appear, or some weekday appears twice.
  const wds = parsed.map((p) => p.wd).filter((x): x is number => x !== null);
  const hasBothLetters = parsed.some((p) => p.letter === 'A') && parsed.some((p) => p.letter === 'B');
  const repeats = new Set(wds).size < wds.length;
  const twoWeeks = !tt.week && r.mode === 'week_ab' && (hasBothLetters || repeats || (named < n / 2 && n >= 8));
  const per = twoWeeks ? Math.floor(n / 2) : n;
  return parsed.map((p, i) => {
    const fallback = r.mode === 'day_cycle' ? null : (r.weekdays[twoWeeks ? i % Math.max(1, per) : i] ?? null);
    const weekday = named >= Math.min(2, n) ? p.wd : fallback;
    let half: 'A' | 'B' | null = null;
    if (twoWeeks) half = hasBothLetters ? p.letter : i < per ? 'A' : 'B';
    return { weekday, half };
  });
}

/**
 * Map a calendar date to a timetable column (or null when there is no school that day).
 * `letter` is the year's Week A/B for that date (from weekLetterFor); it picks the half of a both-weeks document.
 * Without a year rotation, a both-weeks document falls back to its own anchor date.
 */
export function columnForDate(tt: Timetable, date: string, noSchool: (d: string) => boolean = () => false, letter: 'A' | 'B' | null = null): number | null {
  const r = tt.rotation;
  const wd = weekday(date);
  if (noSchool(date)) return null;
  if (r.mode !== 'day_cycle') {
    const info = columnInfo(tt);
    const halves = info.some((c) => c.half);
    let want: 'A' | 'B' | null = null;
    if (halves) {
      want = letter;
      if (!want) {
        if (!r.anchor_date) want = 'A';
        else {
          const weeks = Math.floor(diffDays(startOfWeek(date, true), startOfWeek(r.anchor_date, true)) / 7);
          want = ((weeks % 2) + 2) % 2 === 0 ? 'A' : 'B';
        }
      }
    }
    const i = info.findIndex((c) => c.weekday === wd && (!halves || c.half === want));
    return i >= 0 ? i : null;
  }
  // day_cycle: count school days from the anchor (Day 1), skipping weekends outside `weekdays`, holidays and skip_dates.
  if (!r.weekdays.includes(wd) || !r.anchor_date || r.skip_dates.includes(date)) return null;
  const forward = date >= r.anchor_date;
  let n = 0;
  let d = r.anchor_date;
  for (let guard = 0; d !== date && guard < 800; guard++) {
    d = addDays(d, forward ? 1 : -1);
    if (r.weekdays.includes(weekday(d)) && !r.skip_dates.includes(d) && !noSchool(d)) n += forward ? 1 : -1;
  }
  const len = Math.max(1, Math.min(r.cycle_length, tt.columns.length || r.cycle_length));
  return ((n % len) + len) % len;
}

export function lessonsForDate(tts: Timetable[], date: string, events: DayEvents = [], schedule?: WeekSchedule | null): Lesson[] {
  if (examReplacesLessons(date, events)) return [];
  const tt = timetableForDate(tts, date, schedule, events);
  if (!tt) return [];
  const col = columnForDate(tt, date, (d) => isNoSchoolDay(d, events), weekLetterFor(schedule, date, events));
  if (col === null) return [];
  return lessonsInColumn(tt, col);
}

/** The lessons of one column of a timetable, top to bottom (double periods merged). */
export function lessonsInColumn(tt: Timetable, col: number): Lesson[] {
  return tt.rows
    .map((row, ri) => {
      const cell = tt.cells.find((c) => c.col === col && c.row <= ri && ri < c.row + (c.rowspan ?? 1));
      if (cell && cell.row !== ri) return null; // continuation of a double period
      const span = cell?.rowspan ?? 1;
      const kind = cell?.kind ?? (row.kind === 'lesson' ? 'free' : (row.kind as TimetableCell['kind']));
      return {
        timetable_id: tt.id,
        col,
        row: ri,
        slot: slotKey(tt.id, col, ri),
        label: cell?.label || (kind === 'break' ? 'Break' : kind === 'lunch' ? 'Lunch' : kind === 'free' ? 'Free' : ''),
        rowLabel: row.label,
        kind,
        subject_id: cell?.subject_id ?? null,
        teacher: cell?.teacher ?? '',
        room: cell?.room ?? '',
        class_code: cell?.class_code ?? '',
        start: row.start,
        end: tt.rows[ri + span - 1]?.end ?? row.end,
      } as Lesson;
    })
    .filter((x): x is Lesson => !!x);
}

export function currentAndNext(lessons: Lesson[], time: string) {
  const t = timeToMinutes(time);
  const timed = lessons.filter((l) => l.start && l.end);
  const current = timed.find((l) => timeToMinutes(l.start!) <= t && t < timeToMinutes(l.end!)) ?? null;
  const next = timed.find((l) => timeToMinutes(l.start!) > t && l.kind !== 'break' && l.kind !== 'lunch') ?? null;
  return { current, next, minutesLeft: current ? timeToMinutes(current.end!) - t : null };
}

/** The next scheduled lesson for a subject at or after a wall time (used by "next lesson" date entry). */
export function nextLessonForSubject(tts: Timetable[], subjectId: string, fromWall: string, events: DayEvents = [], days = 45, schedule?: WeekSchedule | null) {
  const today = fromWall.slice(0, 10);
  const nowMin = timeToMinutes(fromWall.slice(11, 16) || '00:00');
  for (let i = 0; i < days; i++) {
    const d = addDays(today, i);
    for (const l of lessonsForDate(tts, d, events, schedule)) {
      if (l.subject_id !== subjectId) continue;
      if (i === 0 && l.start && timeToMinutes(l.start) <= nowMin) continue;
      return { date: d, lesson: l };
    }
  }
  return null;
}

export type HighlightKind = 'summative' | 'formative' | 'meeting' | 'event' | 'session' | 'reminder' | 'study' | 'free' | 'break' | 'lesson';
export interface Highlight {
  kind: HighlightKind;
  title: string;
  ref: { type: 'assignment' | 'event' | 'study_session' | 'reminder' | 'exam'; id: string };
  /** Small label shown before the title, e.g. "Catch-up" or "Exam". */
  badge?: string;
  /** Actual times of a meeting, event, session or reminder (it may cover only part of the period). */
  time?: string | null;
  end?: string | null;
}

/** Lessons on a date that an assessment could belong to (same subject). More than one → ask the student. */
export function candidateSlots(lessons: Lesson[], subjectId: string | null) {
  return lessons.filter((l) => l.subject_id && l.subject_id === subjectId);
}

/**
 * What to highlight on each lesson of a date. An assessment attaches to: its saved timetable slot; else the lesson
 * whose time contains its start time; else the subject's only lesson that day. If the subject has several lessons
 * that day and nothing pins it down, it is reported as `unplaced` so the UI can ask which period.
 */
/**
 * Date-specific overlays on the recurring timetable: nothing here changes the template, and only the period on that
 * date is highlighted. Several activities in one period are all kept; an activity spanning periods marks each one.
 */
export function highlightsForDate(lessons: Lesson[], date: string, assignments: Assignment[], events: CalEvent[], extra: { sessions?: { id: string; title: string; start: string; end: string; status: string }[]; reminders?: { id: string; title: string; at: string; status: string; converted_to?: unknown }[]; exams?: { id: string; title: string; date: string; time: string | null; duration_minutes: number; assignment_id?: string | null }[] } = {}) {
  const map = new Map<string, Highlight[]>();
  const unplaced: Assignment[] = [];
  const add = (slot: string, h: Highlight) => map.set(slot, [...(map.get(slot) ?? []), h]);
  const overlay = (start: string, end: string, h: Highlight) => {
    const s = timeToMinutes(start);
    const en = Math.max(s + 1, timeToMinutes(end));
    for (const l of lessons) {
      if (!l.start || !l.end) continue;
      if (s < timeToMinutes(l.end) && en > timeToMinutes(l.start)) add(l.slot, h);
    }
  };
  for (const a of assignments) {
    if (a.archived || a.converted_to || a.due_date !== date || a.status === 'cancelled') continue;
    // Catch-ups sit at their own time in whatever period that is (lunch included), not in a lesson of the subject.
    if (a.catch_up) {
      const k: HighlightKind = a.classification === 'formative' ? 'formative' : 'summative';
      const h: Highlight = { kind: k, title: a.title, ref: { type: 'assignment', id: a.id }, badge: 'Catch-up', time: a.start_time ?? a.due_time ?? undefined, end: a.end_time ?? undefined };
      const st = a.start_time ?? a.due_time;
      if (st) overlay(st, a.end_time ?? (a.duration_minutes ? minutesToTime(timeToMinutes(st) + a.duration_minutes) : st), h);
      else unplaced.push(a);
      continue;
    }
    const isAssessment = (a.item_type ?? 'assessment') === 'assessment';
    // Ordinary tasks never sit in a lesson. Assignments only when the student pinned a period or time:
    // a date-only deadline is not forced into an arbitrary class period.
    if (a.item_type === 'task') continue;
    if (!isAssessment && !a.timetable_slot && !a.start_time) continue;
    if (a.classification !== 'summative' && a.classification !== 'formative' && a.format !== 'test') continue;
    const kind: HighlightKind = a.classification === 'formative' ? 'formative' : 'summative';
    const h: Highlight = { kind, title: a.title, ref: { type: 'assignment', id: a.id } };
    const bySlot = a.timetable_slot ? lessons.find((l) => l.slot === a.timetable_slot) : null;
    const time = a.start_time ?? a.due_time;
    const byTime = time ? lessons.find((l) => l.start && l.end && timeToMinutes(l.start) <= timeToMinutes(time) && timeToMinutes(time) < timeToMinutes(l.end)) : null;
    const cands = candidateSlots(lessons, a.subject_id);
    const target = bySlot ?? (byTime && (!a.subject_id || byTime.subject_id === a.subject_id || !cands.length) ? byTime : null) ?? (isAssessment && cands.length === 1 ? cands[0] : null);
    if (target) add(target.slot, h);
    else if (isAssessment && cands.length > 1) unplaced.push(a);
  }
  const linked = new Set(assignments.map((a) => a.id));
  for (const x of extra.exams ?? []) {
    if (x.date !== date || !x.time || (x.assignment_id && linked.has(x.assignment_id))) continue;
    overlay(x.time, minutesToTime(timeToMinutes(x.time) + (x.duration_minutes || 60)), { kind: 'summative', title: x.title, ref: { type: 'exam', id: x.id }, badge: 'Exam', time: x.time, end: minutesToTime(timeToMinutes(x.time) + (x.duration_minutes || 60)) });
  }
  for (const e of events) {
    if (e.all_day || e.converted_to || e.start.slice(0, 10) !== date || e.status === 'cancelled') continue;
    overlay(e.start.slice(11, 16), e.end.slice(11, 16), { kind: isMeetingKind(e.kind) ? 'meeting' : 'event', title: e.title, ref: { type: 'event', id: e.id }, time: e.start.slice(11, 16), end: e.end.slice(11, 16) });
  }
  for (const ss of extra.sessions ?? []) {
    if (ss.start.slice(0, 10) !== date || ss.status !== 'planned') continue;
    overlay(ss.start.slice(11, 16), ss.end.slice(11, 16), { kind: 'session', title: ss.title, ref: { type: 'study_session', id: ss.id }, time: ss.start.slice(11, 16), end: ss.end.slice(11, 16) });
  }
  for (const r of extra.reminders ?? []) {
    if (r.at.slice(0, 10) !== date || r.status !== 'active' || r.converted_to) continue;
    overlay(r.at.slice(11, 16), r.at.slice(11, 16), { kind: 'reminder', title: r.title, ref: { type: 'reminder', id: r.id }, time: r.at.slice(11, 16) });
  }
  return { map, unplaced };
}

export const HIGHLIGHT_DEFAULTS: Record<HighlightKind, { color: string; label: string; icon: string }> = {
  // Colour is reserved for activities that need attention; periods themselves stay neutral.
  summative: { color: '#dc2626', label: 'Summative', icon: '◆' },
  formative: { color: '#ea580c', label: 'Formative', icon: '◇' },
  meeting: { color: '#7c3aed', label: 'Meeting', icon: '●' },
  event: { color: '#16a34a', label: 'Event', icon: '★' },
  session: { color: '#2563eb', label: 'Study session', icon: '⏱' },
  reminder: { color: '#d97706', label: 'Reminder', icon: '⏰' },
  study: { color: '#94a3b8', label: 'Study period', icon: '✎' },
  free: { color: '#a8a29e', label: 'Free period', icon: '○' },
  break: { color: '#9ca3af', label: 'Break / lunch', icon: '–' },
  lesson: { color: '#94a3b8', label: 'Lesson', icon: '' },
};

/** Fill each row's end time from the next row's start when the source only lists start times. */
export function inferEndTimes(rows: { start: string | null; end: string | null }[], lastDuration = 50) {
  return rows.map((r, i) => {
    if (r.end || !r.start) return r;
    const next = rows.slice(i + 1).find((x) => x.start)?.start;
    return { ...r, end: next ?? minutesToTime(timeToMinutes(r.start) + lastDuration) };
  });
}

export function subjectOfLesson(l: Lesson, subjects: Subject[]) {
  return subjects.find((s) => s.id === l.subject_id) ?? null;
}

/**
 * A document that holds both weeks (A then B columns, or headings ending in A/B) split into one draft per week,
 * with each week's cells re-numbered. Returns null when the document holds a single week.
 */
export function splitBothWeeks<C extends { col: number }>(d: { columns: string[]; rows: any[]; cells: C[] }, weekdays: number[] = [1, 2, 3, 4, 5]): { A: { columns: string[]; cells: C[]; weekdays: number[] }; B: { columns: string[]; cells: C[]; weekdays: number[] } } | null {
  const info = columnInfo({ columns: d.columns, week: null, rotation: { mode: 'week_ab', weekdays, anchor_date: null, cycle_length: d.columns.length, skip_dates: [] } as any });
  if (!info.some((c) => c.half)) return null;
  const part = (w: 'A' | 'B') => {
    const idx = info.map((c, i) => (c.half === w ? i : -1)).filter((i) => i >= 0);
    return {
      columns: idx.map((i) => d.columns[i].replace(/[\s\-–(]*(?:week\s*|semana\s*)?[ab]\)?\s*$/i, '').trim() || d.columns[i]),
      cells: d.cells.filter((c) => idx.includes(c.col)).map((c) => ({ ...c, col: idx.indexOf(c.col) })),
      weekdays: idx.map((i, k) => info[i].weekday ?? weekdays[k] ?? 1),
    };
  };
  return { A: part('A'), B: part('B') };
}
