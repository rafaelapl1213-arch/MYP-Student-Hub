import { addDays, diffDays, wallMinutes, minutesToWall } from './dates';

export interface Recurring {
  id: string;
  start: string;
  end: string;
  recurrence: 'none' | 'daily' | 'weekly';
  recurrence_until: string | null;
}

export type Occurrence<T> = T & { occurrence_of: string; occurrence_date: string; id: string };

/** Expand recurring items into concrete occurrences overlapping [rangeStart, rangeEnd) (wall strings). Hard cap: 2 years. */
export function expandRecurring<T extends Recurring>(items: T[], rangeStart: string, rangeEnd: string): Occurrence<T>[] {
  const out: Occurrence<T>[] = [];
  const rs = wallMinutes(rangeStart);
  const re = wallMinutes(rangeEnd);
  for (const it of items) {
    const dur = Math.max(0, wallMinutes(it.end) - wallMinutes(it.start));
    const firstDate = it.start.slice(0, 10);
    if (it.recurrence === 'none' || !it.recurrence) {
      const s = wallMinutes(it.start);
      if (s < re && s + Math.max(dur, 1) > rs) out.push({ ...it, occurrence_of: it.id, occurrence_date: firstDate });
      continue;
    }
    const step = it.recurrence === 'daily' ? 1 : 7;
    const until = it.recurrence_until ?? addDays(firstDate, 730);
    const rangeStartDate = rangeStart.slice(0, 10);
    // jump close to range start
    let k = Math.max(0, Math.floor((diffDays(rangeStartDate, firstDate) - 1) / step));
    for (let guard = 0; guard < 1000; guard++, k++) {
      const date = addDays(firstDate, k * step);
      if (date > until) break;
      const s = wallMinutes(it.start) + k * step * 1440;
      if (s >= re) break;
      if (s + Math.max(dur, 1) > rs) {
        out.push({
          ...it,
          id: k === 0 ? it.id : `${it.id}@${date}`,
          occurrence_of: it.id,
          occurrence_date: date,
          start: minutesToWall(s),
          end: minutesToWall(s + dur),
        });
      }
    }
  }
  return out;
}
