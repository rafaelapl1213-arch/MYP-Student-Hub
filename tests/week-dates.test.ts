import { describe, it, expect } from 'vitest';
import { timetableSchema, weekScheduleSchema } from '../shared/schema';
import { columnForDate, columnInfo, lessonsForDate, currentAndNext, weekLetterFor, timetableForDate } from '../shared/timetable';
import { todayIn, toWall, addDays } from '../shared/dates';

// Reproduces the 2.1.0 report: Monday 7 Dec 2026, Week B. The Week B timetable (5 day columns) had been saved with the
// legacy "both weeks in one document" rotation, so Wed B showed 7 Dec, Thu B 8 Dec, Mon B 14 Dec, Tue B 15 Dec, Fri B nothing.
const base = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', confirmed: true };
const rows = [
  { id: 'r0', label: 'P1', start: '07:10', end: '08:00', kind: 'lesson' },
  { id: 'r1', label: 'P2', start: '08:00', end: '08:50', kind: 'lesson' },
];
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const mk = (week: 'A' | 'B', o: any = {}) => timetableSchema.parse({
  id: `tt${week}`, ...base, name: `Week ${week}`, week, rows,
  columns: days.map((d) => `${d} ${week}`),
  cells: days.map((d, i) => ({ col: i, row: 0, label: `${d.slice(0, 3)}-${week}` })),
  ...o,
});
const legacyB = mk('B', { rotation: { mode: 'week_ab', weekdays: [1, 2, 3, 4, 5], anchor_date: '2026-11-30' } });
const A = mk('A');
const schedule = weekScheduleSchema.parse({ mode: 'ab', reference_monday: '2026-12-07', reference_week: 'B' });

describe('2.1.0 date bug: single-week timetable saved with the both-weeks rotation', () => {
  it('maps Mon–Fri B onto 7–11 Dec 2026', () => {
    const want = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];
    want.forEach((d, i) => expect(columnForDate(legacyB, d, undefined, 'B')).toBe(i));
    expect(columnForDate(legacyB, '2026-12-12', undefined, 'B')).toBeNull();
    expect(columnInfo(legacyB).every((c) => c.half === null)).toBe(true);
  });
  it('Today shows Monday B lessons on 7 Dec and Friday B on 11 Dec', () => {
    expect(weekLetterFor(schedule, '2026-12-07')).toBe('B');
    expect(lessonsForDate([A, legacyB], '2026-12-07', [], schedule)[0].label).toBe('Mon-B');
    expect(lessonsForDate([A, legacyB], '2026-12-09', [], schedule)[0].label).toBe('Wed-B');
    expect(lessonsForDate([A, legacyB], '2026-12-11', [], schedule)[0].label).toBe('Fri-B');
    expect(lessonsForDate([A, legacyB], '2026-12-14', [], schedule)[0].label).toBe('Mon-A');
  });
  it('current/next lesson at 07:30 on Monday 7 Dec', () => {
    const { current } = currentAndNext(lessonsForDate([A, legacyB], '2026-12-07', [], schedule), '07:30');
    expect(current?.label).toBe('Mon-B');
  });
  it('a real both-weeks document (10 columns) still alternates by the year letter', () => {
    const both = timetableSchema.parse({ id: 'both', ...base, name: 'Both', rows,
      columns: [...days.map((d) => `${d} A`), ...days.map((d) => `${d} B`)],
      cells: [...days, ...days].map((d, i) => ({ col: i, row: 0, label: `${d.slice(0, 3)}-${i < 5 ? 'A' : 'B'}` })),
      rotation: { mode: 'week_ab', weekdays: [1, 2, 3, 4, 5], anchor_date: '2026-11-30' } });
    expect(columnForDate(both, '2026-12-07', undefined, 'B')).toBe(5);
    expect(columnForDate(both, '2026-12-07', undefined, 'A')).toBe(0);
    expect(columnForDate(both, '2026-12-11', undefined, 'B')).toBe(9);
    expect(lessonsForDate([both], '2026-12-14', [], schedule)[0].label).toBe('Mon-A');
  });
  it('Spanish headings (Lunes … Viernes) map by name, not position', () => {
    const es = mk('B', { columns: ['Viernes', 'Lunes', 'Martes', 'Miércoles', 'Jueves'] });
    expect(columnForDate(es, '2026-12-07')).toBe(1);
    expect(columnForDate(es, '2026-12-11')).toBe(0);
    expect(columnForDate(es, '2026-12-09')).toBe(3);
  });
});

describe('the student\'s "today" across timezones (7 Dec 2026, 22:30 in El Salvador = 04:30 UTC on 8 Dec)', () => {
  const instant = Date.parse('2026-12-08T04:30:00Z');
  it('El Salvador is still Monday 7 Dec, Week B', () => {
    expect(todayIn('America/El_Salvador', instant)).toBe('2026-12-07');
    expect(toWall(instant, 'America/El_Salvador').slice(11, 16)).toBe('22:30');
    expect(weekLetterFor(schedule, todayIn('America/El_Salvador', instant))).toBe('B');
  });
  it('other zones see their own date', () => {
    expect(todayIn('UTC', instant)).toBe('2026-12-08');
    expect(todayIn('Asia/Tokyo', instant)).toBe('2026-12-08');
    expect(todayIn('America/Los_Angeles', instant)).toBe('2026-12-07');
    expect(todayIn('Pacific/Kiritimati', instant)).toBe('2026-12-08');
    expect(todayIn('Pacific/Pago_Pago', instant)).toBe('2026-12-07');
  });
});

describe('automatic week switching', () => {
  it('alternates overnight, across weekends, month and year boundaries', () => {
    expect(weekLetterFor(schedule, '2026-12-13')).toBe('B'); // Sunday stays in the week
    expect(weekLetterFor(schedule, '2026-12-14')).toBe('A');
    expect(weekLetterFor(schedule, '2026-12-28')).toBe('A');
    expect(weekLetterFor(schedule, '2027-01-04')).toBe('B'); // across the year
    expect(weekLetterFor(schedule, '2026-11-30')).toBe('A'); // before the reference
    expect(weekLetterFor(schedule, addDays('2026-12-07', 7 * 51))).toBe('A');
  });
  it('holiday weeks: pause keeps the letter for the next school week; continue keeps counting', () => {
    const hol = [{ kind: 'holiday', start: '2026-12-14', end: '2026-12-18' }] as any;
    const pause = weekScheduleSchema.parse({ mode: 'ab', reference_monday: '2026-12-07', reference_week: 'B', holidays: 'pause' });
    const cont = weekScheduleSchema.parse({ mode: 'ab', reference_monday: '2026-12-07', reference_week: 'B', holidays: 'continue' });
    expect(weekLetterFor(pause, '2026-12-21', hol)).toBe('A');
    expect(weekLetterFor(cont, '2026-12-21', hol)).toBe('B');
  });
  it('"This week should actually be Week A" corrects this and future weeks, not past ones', () => {
    const fixed = weekScheduleSchema.parse({ ...schedule, overrides: [{ week_start: '2026-12-07', week: 'A', scope: 'from' }] });
    expect(weekLetterFor(fixed, '2026-12-09')).toBe('A');
    expect(weekLetterFor(fixed, '2026-12-14')).toBe('B');
    expect(weekLetterFor(fixed, '2026-11-30')).toBe('A'); // unchanged: it was Week A before the correction
  });
  it('a timetable only applies on its own week', () => {
    expect(timetableForDate([A, legacyB], '2026-12-08', schedule)?.id).toBe('ttB');
    expect(timetableForDate([A, legacyB], '2026-12-15', schedule)?.id).toBe('ttA');
  });
});

import { splitBothWeeks } from '../shared/timetable';
describe('one document with both weeks', () => {
  it('splits into Week A and Week B with re-numbered cells', () => {
    const cols = [...days.map((d) => `${d} A`), ...days.map((d) => `${d} B`)];
    const cells = cols.map((c, i) => ({ col: i, row: 0, label: c }));
    const s = splitBothWeeks({ columns: cols, rows, cells })!;
    expect(s.A.columns).toEqual(days);
    expect(s.B.cells.map((c) => [c.col, c.label])).toEqual(days.map((d, i) => [i, `${d} B`]));
    expect(s.B.weekdays).toEqual([1, 2, 3, 4, 5]);
  });
  it('repeated weekdays without letters split as first half A, second half B', () => {
    const s = splitBothWeeks({ columns: [...days, ...days], rows, cells: [{ col: 7, row: 0 }] })!;
    expect(s.B.cells[0].col).toBe(2);
  });
  it('a single week is not split', () => {
    expect(splitBothWeeks({ columns: days.map((d) => `${d} B`), rows, cells: [] })).toBeNull();
  });
});
