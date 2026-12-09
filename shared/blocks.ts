import type { TimeBlock, WeekSchedule, CalEvent } from './schema';
import { addDays, diffDays, startOfWeek, weekday, timeToMinutes, minutesToTime } from './dates';
import { weekLetterFor, lessonsForDate, examReplacesLessons } from './timetable';
import type { Timetable } from './schema';

export interface BlockOccurrence {
  /** `${seriesId}:${date}` — the date is the series date (before any move), so edits target the right occurrence. */
  id: string;
  seriesId: string;
  seriesDate: string;
  title: string;
  start: string; // YYYY-MM-DDTHH:mm
  end: string;
  color: string;
  availability: TimeBlock['availability'];
  recurring: boolean;
  moved: boolean;
}

/** Does the series have an occurrence on this (series) date? */
export function blockOccursOn(b: TimeBlock, date: string, schedule?: WeekSchedule | null, events: Pick<CalEvent, 'kind' | 'start' | 'end'>[] = []): boolean {
  if (date < b.start_date || (b.until && date > b.until) || b.exceptions.includes(date)) return false;
  const wd = weekday(date);
  switch (b.repeat) {
    case 'none': return date === b.start_date;
    case 'daily': break;
    case 'weekdays': if (wd === 0 || wd === 6) return false; break;
    case 'weekends': if (wd !== 0 && wd !== 6) return false; break;
    case 'days': if (!b.days.includes(wd)) return false; break;
  }
  if (b.interval_weeks > 1) {
    const weeks = Math.floor(diffDays(startOfWeek(date, true), startOfWeek(b.start_date, true)) / 7);
    if (weeks % b.interval_weeks !== 0) return false;
  }
  if (b.week && weekLetterFor(schedule, date, events) !== b.week) return false;
  return true;
}

const at = (date: string, t: string) => `${date}T${t}`;
function endFor(date: string, start: string, end: string) {
  // A block ending at or before it starts crosses midnight (e.g. sleep 22:00–06:30).
  return timeToMinutes(end) <= timeToMinutes(start) ? at(addDays(date, 1), end) : at(date, end);
}

/** Occurrences that start in [from, to) (dates), with single-occurrence moves and edits applied. */
export function blockOccurrences(blocks: TimeBlock[], from: string, to: string, schedule?: WeekSchedule | null, events: Pick<CalEvent, 'kind' | 'start' | 'end'>[] = []): BlockOccurrence[] {
  const out: BlockOccurrence[] = [];
  for (const b of blocks) {
    // Look a little outside the range so a moved occurrence that lands inside it is found.
    for (let d = addDays(from, -14); d < addDays(to, 14); d = addDays(d, 1)) {
      if (!blockOccursOn(b, d, schedule, events)) continue;
      const o = b.overrides.find((x) => x.date === d);
      const date = o?.new_date ?? d;
      if (date < from || date >= to) continue;
      const st = o?.start_time ?? b.start_time;
      const en = o?.end_time ?? b.end_time;
      out.push({ id: `${b.id}:${d}`, seriesId: b.id, seriesDate: d, title: o?.title ?? b.title, start: at(date, st), end: endFor(date, st, en), color: b.color, availability: b.availability, recurring: b.repeat !== 'none', moved: !!o });
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

/** Change one occurrence only: an override on that series date (the series itself is unchanged). */
export function editOccurrence(b: TimeBlock, seriesDate: string, patch: { date?: string; start_time?: string; end_time?: string; title?: string | null }): Pick<TimeBlock, 'overrides'> {
  const cur = b.overrides.find((x) => x.date === seriesDate);
  const next = { date: seriesDate, start_time: patch.start_time ?? cur?.start_time ?? b.start_time, end_time: patch.end_time ?? cur?.end_time ?? b.end_time, title: patch.title !== undefined ? patch.title : cur?.title ?? null, new_date: patch.date && patch.date !== seriesDate ? patch.date : patch.date === seriesDate ? null : cur?.new_date ?? null };
  return { overrides: [...b.overrides.filter((x) => x.date !== seriesDate), next] };
}

/** Remove one occurrence only. */
export function deleteOccurrence(b: TimeBlock, seriesDate: string): Pick<TimeBlock, 'exceptions' | 'overrides'> {
  return { exceptions: [...new Set([...b.exceptions, seriesDate])].sort(), overrides: b.overrides.filter((x) => x.date !== seriesDate) };
}

/* ---------------- availability (used by the study planner) ---------------- */

export interface Interval { start: number; end: number; reason: string } // minutes from the day's midnight

/**
 * Minutes of a date that are NOT available for planned study: before wake-up / after bedtime, school lessons,
 * exams, timed events and meetings, busy or personal time blocks, and already planned sessions. "Available for
 * study" blocks are free; "flexible" blocks are free but used last (the planner may still choose them).
 */
export function unavailable(date: string, input: {
  wake: string; bed: string;
  timetables?: Timetable[]; schedule?: WeekSchedule | null; events?: CalEvent[];
  blocks?: TimeBlock[]; sessions?: { start: string; end: string; status: string }[];
  exams?: { date: string; time: string | null; duration_minutes: number }[];
}): Interval[] {
  const out: Interval[] = [];
  const wake = timeToMinutes(input.wake);
  const bed = timeToMinutes(input.bed);
  if (bed > wake) { out.push({ start: 0, end: wake, reason: 'asleep' }); out.push({ start: bed, end: 1440, reason: 'asleep' }); }
  else out.push({ start: bed, end: wake, reason: 'asleep' });
  const evs = input.events ?? [];
  if (input.timetables?.length && !examReplacesLessons(date, evs)) {
    const ls = lessonsForDate(input.timetables, date, evs, input.schedule).filter((l) => l.start && l.end);
    if (ls.length) out.push({ start: Math.min(...ls.map((l) => timeToMinutes(l.start!))), end: Math.max(...ls.map((l) => timeToMinutes(l.end!))), reason: 'school' });
  }
  for (const x of input.exams ?? []) if (x.date === date && x.time) out.push({ start: timeToMinutes(x.time), end: timeToMinutes(x.time) + (x.duration_minutes || 60), reason: 'exam' });
  for (const e of evs) {
    if (e.all_day || e.status === 'cancelled' || e.converted_to || e.kind === 'exam_session' || e.kind === 'holiday' || e.kind === 'planning_day') continue;
    const s = e.start.slice(0, 10), en = e.end.slice(0, 10);
    if (s > date || en < date) continue;
    out.push({ start: s < date ? 0 : timeToMinutes(e.start.slice(11, 16)), end: en > date ? 1440 : timeToMinutes(e.end.slice(11, 16)), reason: e.title });
  }
  for (const o of blockOccurrences(input.blocks ?? [], addDays(date, -1), addDays(date, 1), input.schedule, evs)) {
    if (o.availability === 'study' || o.availability === 'flexible') continue;
    const s = o.start.slice(0, 10), en = o.end.slice(0, 10);
    if (s > date || en < date) continue;
    out.push({ start: s < date ? 0 : timeToMinutes(o.start.slice(11)), end: en > date ? 1440 : timeToMinutes(o.end.slice(11)), reason: o.title });
  }
  for (const ss of input.sessions ?? []) if (ss.status === 'planned' && ss.start.slice(0, 10) === date) out.push({ start: timeToMinutes(ss.start.slice(11, 16)), end: timeToMinutes(ss.end.slice(11, 16)), reason: 'planned session' });
  return out.sort((a, b) => a.start - b.start);
}

/** Free windows of at least `min` minutes on a date. */
export function freeWindows(date: string, busy: Interval[], min = 25): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = [];
  let t = 0;
  for (const b of [...busy].sort((a, c) => a.start - c.start)) {
    if (b.start - t >= min) out.push({ start: minutesToTime(t), end: minutesToTime(b.start) });
    t = Math.max(t, b.end);
  }
  if (1440 - t >= min) out.push({ start: minutesToTime(t), end: minutesToTime(Math.min(1439, 1440)) });
  return out.map((w) => ({ ...w, end: w.end === '00:00' ? '23:59' : w.end }));
}
