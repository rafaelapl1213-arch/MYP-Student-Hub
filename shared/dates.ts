/** Date utilities. Wall-clock strings ("YYYY-MM-DDTHH:mm") are interpreted in the student's chosen IANA time zone. */

export const pad = (n: number) => String(n).padStart(2, '0');

export function systemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

export interface WallParts {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
  s: number;
  weekday: number;
}

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The wall-clock parts of an instant in a time zone. */
export function wallParts(instant: Date | number, tz: string): WallParts {
  const p: Record<string, string> = {};
  for (const part of partsFormatter(tz).formatToParts(new Date(instant))) p[part.type] = part.value;
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, s: +p.second, weekday: WD[p.weekday] ?? 0 };
}

/** Offset (ms) of tz from UTC at the given instant. */
function offsetAt(instant: number, tz: string): number {
  const w = wallParts(instant, tz);
  const asUtc = Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * Convert a wall-clock time in `tz` to a UTC instant (ms).
 * Non-existent times (DST spring-forward gap) resolve forward; ambiguous times resolve to the earlier instant.
 */
export function zonedToUtc(date: string, time: string | null | undefined, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (time || '00:00').split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const oBefore = offsetAt(guess - 86400000, tz);
  const oAfter = offsetAt(guess + 86400000, tz);
  const matches = (t: number) => {
    const w = wallParts(t, tz);
    return w.y === y && w.m === m && w.d === d && w.h === hh && w.min === mm;
  };
  const cands = [...new Set([guess - oBefore, guess - oAfter, guess - offsetAt(guess, tz)])].filter(matches);
  if (cands.length) return Math.min(...cands); // ambiguous (DST overlap) → earlier instant
  return guess - oBefore; // non-existent (DST gap) → shift forward by the gap
}

export function wallToUtc(wall: string, tz: string): number {
  const [d, t] = wall.split('T');
  return zonedToUtc(d, t, tz);
}

export function toWall(instant: number | Date, tz: string): string {
  const w = wallParts(instant, tz);
  return `${w.y}-${pad(w.m)}-${pad(w.d)}T${pad(w.h)}:${pad(w.min)}`;
}
export function todayIn(tz: string, now: number = Date.now()): string {
  return toWall(now, tz).slice(0, 10);
}

/* ---- pure calendar-date arithmetic on YYYY-MM-DD strings (time-zone free) ---- */
export function parseDate(d: string): Date {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd));
}
export function fmtDate(dt: Date): string {
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
export function addDays(d: string, n: number): string {
  const dt = parseDate(d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fmtDate(dt);
}
export function diffDays(a: string, b: string): number {
  return Math.round((parseDate(a).getTime() - parseDate(b).getTime()) / 86400000);
}
export function weekday(d: string): number {
  return parseDate(d).getUTCDay();
}
export function startOfWeek(d: string, mondayFirst = true): string {
  const wd = weekday(d);
  const back = mondayFirst ? (wd + 6) % 7 : wd;
  return addDays(d, -back);
}
export function isoWeekKey(d: string): string {
  const dt = parseDate(d);
  const day = (dt.getUTCDay() + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - day + 3);
  const firstThu = new Date(Date.UTC(dt.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((dt.getTime() - firstThu.getTime()) / 86400000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
  return `${dt.getUTCFullYear()}-W${pad(week)}`;
}

/* ---- wall-time arithmetic ("YYYY-MM-DDTHH:mm"), time-zone free ---- */
export function wallMinutes(wall: string): number {
  const [d, t] = wall.split('T');
  const [h, m] = (t || '00:00').split(':').map(Number);
  return parseDate(d).getTime() / 60000 + h * 60 + m;
}
export function minutesToWall(total: number): string {
  const dt = new Date(total * 60000);
  return `${fmtDate(dt)}T${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}`;
}
export function addMinutesWall(wall: string, n: number): string {
  return minutesToWall(wallMinutes(wall) + n);
}
export function timeToMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
export function minutesToTime(n: number): string {
  const x = ((n % 1440) + 1440) % 1440;
  return `${pad(Math.floor(x / 60))}:${pad(x % 60)}`;
}

/** Deadline of an assignment as a wall time. Missing time = end of day (23:59). */
export function dueWall(due_date: string, due_time: string | null | undefined): string {
  return `${due_date}T${due_time || '23:59'}`;
}

export function humanDuration(mins: number): string {
  const m = Math.max(0, Math.round(mins));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/** "in 3 days", "tomorrow", "2 days ago" relative to today (dates only). */
export function relativeDay(target: string, today: string): string {
  const n = diffDays(target, today);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  if (n > 1) return `in ${n} days`;
  return `${-n} days ago`;
}

export function uid(): string {
  const g: any = globalThis as any;
  if (g.crypto?.randomUUID) return g.crypto.randomUUID();
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
