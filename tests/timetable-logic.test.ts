import { describe, it, expect } from 'vitest';
import { timetableSchema, assignmentSchema, eventSchema, weekScheduleSchema } from '../shared/schema';
import { columnForDate, lessonsForDate, currentAndNext, nextLessonForSubject, highlightsForDate, timetableForDate, weekLetterFor } from '../shared/timetable';

const base = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
const rows = [
  { id: 'r0', label: 'P1', start: '07:10', end: '08:00', kind: 'lesson' },
  { id: 'r1', label: 'P2', start: '08:00', end: '08:50', kind: 'lesson' },
  { id: 'r2', label: 'Break', start: '08:50', end: '09:10', kind: 'break' },
  { id: 'r3', label: 'P3', start: '09:10', end: '10:00', kind: 'lesson' },
];
const TT = (o: any) => timetableSchema.parse({ id: 'tt', ...base, name: 'Main', rows, confirmed: true, ...o });
const weekly = TT({
  columns: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  cells: [
    { col: 0, row: 0, rowspan: 2, subject_id: 'chem', label: 'Chemistry' },
    { col: 0, row: 3, subject_id: 'phe', label: 'PHE' },
    { col: 3, row: 0, subject_id: 'phy', label: 'Physics' },
    { col: 3, row: 1, subject_id: 'phy', label: 'Physics' },
    { col: 3, row: 3, subject_id: 'maths', label: 'Maths' },
    { col: 1, row: 3, kind: 'study', label: 'Study' },
  ],
});
// 2026-12-07 Monday, 12-10 Thursday
describe('rotation', () => {
  it('weekdays', () => {
    expect(columnForDate(weekly, '2026-12-07')).toBe(0);
    expect(columnForDate(weekly, '2026-12-10')).toBe(3);
    expect(columnForDate(weekly, '2026-12-12')).toBeNull();
  });
  it('Week A / Week B alternates from an anchor', () => {
    const ab = TT({ columns: ['Mon A', 'Tue A', 'Wed A', 'Thu A', 'Fri A', 'Mon B', 'Tue B', 'Wed B', 'Thu B', 'Fri B'], rotation: { mode: 'week_ab', weekdays: [1, 2, 3, 4, 5], anchor_date: '2026-11-30' } });
    expect(columnForDate(ab, '2026-11-30')).toBe(0);
    expect(columnForDate(ab, '2026-12-07')).toBe(5);
    expect(columnForDate(ab, '2026-12-11')).toBe(9);
    expect(columnForDate(ab, '2026-12-18')).toBe(4);
    expect(columnForDate(ab, '2026-12-14')).toBe(0);
    expect(columnForDate(ab, '2026-11-27')).toBe(9); // before the anchor
  });
  it('day cycles skip weekends, holidays and skip dates (do not assume 7-day repetition)', () => {
    const cyc = TT({ columns: ['Day 1', 'Day 2', 'Day 3', 'Day 4', 'Day 5', 'Day 6'], rotation: { mode: 'day_cycle', weekdays: [1, 2, 3, 4, 5], anchor_date: '2026-12-01', cycle_length: 6, skip_dates: ['2026-12-03'] } });
    expect(columnForDate(cyc, '2026-12-01')).toBe(0); // Tue = Day 1
    expect(columnForDate(cyc, '2026-12-02')).toBe(1);
    expect(columnForDate(cyc, '2026-12-03')).toBeNull(); // skipped
    expect(columnForDate(cyc, '2026-12-04')).toBe(2); // Fri = Day 3
    expect(columnForDate(cyc, '2026-12-07')).toBe(3); // Mon = Day 4
    expect(columnForDate(cyc, '2026-12-10')).toBe(0); // Thu = Day 1 again (cycle of 6)
    const hol = (d: string) => d === '2026-12-07';
    expect(columnForDate(cyc, '2026-12-08', hol)).toBe(3); // holiday shifts the cycle
  });
});

describe('daily lessons', () => {
  it('double periods, breaks, free and study periods', () => {
    const l = lessonsForDate([weekly], '2026-12-07');
    expect(l.map((x) => [x.rowLabel, x.kind, x.label, x.start, x.end])).toEqual([
      ['P1', 'lesson', 'Chemistry', '07:10', '08:50'],
      ['Break', 'break', 'Break', '08:50', '09:10'],
      ['P3', 'lesson', 'PHE', '09:10', '10:00'],
    ]);
    expect(lessonsForDate([weekly], '2026-12-08').find((x) => x.rowLabel === 'P1')?.kind).toBe('free');
    expect(lessonsForDate([weekly], '2026-12-08').find((x) => x.rowLabel === 'P3')?.kind).toBe('study');
  });
  it('holidays cancel lessons; temporary timetables override the regular one', () => {
    const hol = eventSchema.parse({ id: 'h', ...base, title: 'Holiday', kind: 'holiday', start: '2026-12-07T00:00', end: '2026-12-07T23:59', all_day: true });
    expect(lessonsForDate([weekly], '2026-12-07', [hol])).toEqual([]);
    const exam = TT({ id: 'exam', kind: 'exam', valid_from: '2026-12-07', valid_to: '2026-12-11', columns: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], cells: [{ col: 0, row: 0, label: 'Exam: Chemistry', subject_id: 'chem' }] });
    expect(timetableForDate([weekly, exam], '2026-12-07')?.id).toBe('exam');
    expect(timetableForDate([weekly, exam], '2026-12-14')?.id).toBe('tt');
  });
  it('current lesson, next lesson and time remaining', () => {
    const l = lessonsForDate([weekly], '2026-12-10');
    const r = currentAndNext(l, '08:20');
    expect(r.current?.label).toBe('Physics');
    expect(r.minutesLeft).toBe(30);
    expect(r.next?.label).toBe('Maths');
  });
  it('next scheduled lesson of a subject', () => {
    expect(nextLessonForSubject([weekly], 'phy', '2026-12-07T12:00')).toMatchObject({ date: '2026-12-10', lesson: { start: '07:10' } });
    expect(nextLessonForSubject([weekly], 'chem', '2026-12-07T07:00')).toMatchObject({ date: '2026-12-07' });
    expect(nextLessonForSubject([weekly], 'chem', '2026-12-07T09:00')).toMatchObject({ date: '2026-12-14' });
  });
});

describe('period highlighting', () => {
  const A = (o: any) => assignmentSchema.parse({ id: Math.random().toString(36), ...base, title: 't', due_date: '2026-12-10', ...o });
  const l = lessonsForDate([weekly], '2026-12-10');
  it('places assessments by slot, by time, or by the only lesson of that subject; asks when ambiguous', () => {
    const items = [
      A({ id: 'sum', item_type: 'assessment', title: 'Physics test Crit B', subject_id: 'phy', classification: 'summative', start_time: '08:10' }),
      A({ id: 'form', item_type: 'assessment', title: 'Maths quiz', subject_id: 'maths', classification: 'formative' }),
      A({ id: 'amb', item_type: 'assessment', title: 'Physics practical', subject_id: 'phy', classification: 'formative' }),
      A({ id: 'learn', title: 'Worksheet', subject_id: 'maths', classification: 'learning' }),
    ];
    const ev = [eventSchema.parse({ id: 'm', ...base, title: 'PP supervisor meeting', kind: 'supervisor_meeting', start: '2026-12-10T09:30', end: '2026-12-10T09:45' })];
    const h = highlightsForDate(l, '2026-12-10', items, ev);
    const p2 = l.find((x) => x.rowLabel === 'P2')!;
    const p3 = l.find((x) => x.rowLabel === 'P3')!;
    expect(h.map.get(p2.slot)?.map((x) => x.kind)).toEqual(['summative']);
    expect(h.map.get(p3.slot)?.map((x) => x.kind)).toEqual(['formative', 'meeting']); // both shown, nothing hidden; a supervisor meeting is a meeting (purple)
    expect(h.unplaced.map((a) => a.id)).toEqual(['amb']); // two physics lessons that day → ask
    expect([...h.map.values()].flat().some((x) => x.title === 'Worksheet')).toBe(false); // learning experiences don't highlight
  });
});

describe('2.0.1: deadlines and ordinary tasks are not forced into periods', () => {
  const A = (o: any) => assignmentSchema.parse({ id: Math.random().toString(36), ...base, title: 't', due_date: '2026-12-10', ...o });
  const l = lessonsForDate([weekly], '2026-12-10');
  it('a date-only summative assignment, a task and a cancelled meeting are not placed; a pinned assignment is', () => {
    const p3 = l.find((x) => x.rowLabel === 'P3')!;
    const items = [
      A({ id: 'essay', item_type: 'assignment', title: 'Maths essay', subject_id: 'maths', classification: 'summative' }),
      A({ id: 'task', item_type: 'task', title: 'Print notes', subject_id: 'maths', classification: 'summative', start_time: '09:20' }),
      A({ id: 'pres', item_type: 'assignment', title: 'Maths presentation', subject_id: 'maths', classification: 'summative', timetable_slot: p3.slot }),
    ];
    const ev = [eventSchema.parse({ id: 'c', ...base, title: 'Cancelled', kind: 'meeting', status: 'cancelled', start: '2026-12-10T09:30', end: '2026-12-10T09:45' })];
    const h = highlightsForDate(l, '2026-12-10', items, ev);
    expect([...h.map.values()].flat().map((x) => x.title)).toEqual(['Maths presentation']);
    expect(h.unplaced).toEqual([]);
  });
  it('several meetings in one period are all kept, on top of the lesson', () => {
    const p1 = l.find((x) => x.rowLabel === 'P1')!;
    const ev = ['a', 'b'].map((id) => eventSchema.parse({ id, ...base, title: 'Meeting ' + id, kind: 'meeting', start: '2026-12-10T07:20', end: '2026-12-10T07:40' }));
    const h = highlightsForDate(l, '2026-12-10', [], ev);
    expect(h.map.get(p1.slot)?.map((x) => x.title)).toEqual(['Meeting a', 'Meeting b']);
    expect(p1.label).toBe('Physics'); // the lesson itself is unchanged
  });
});

describe('2.0.1: Week A / Week B as two separate timetables', () => {
  // Physics is P1 on Thursday in Week A, P3 on Thursday in Week B.
  const ttA = TT({ id: 'A', week: 'A', name: 'Week A', columns: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], cells: [{ col: 3, row: 0, subject_id: 'phy', label: 'Physics' }] });
  const ttB = TT({ id: 'B', week: 'B', name: 'Week B', columns: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], cells: [{ col: 3, row: 3, subject_id: 'phy', label: 'Physics' }] });
  const S = (o: any) => weekScheduleSchema.parse({ mode: 'ab', reference_monday: '2026-11-30', reference_week: 'A', ...o });
  const holiday = (from: string, to: string) => eventSchema.parse({ id: 'h' + from, ...base, title: 'Holiday', kind: 'holiday', all_day: true, start: from + 'T00:00', end: to + 'T23:59' });

  it('alternates from the reference Monday, not from calendar week numbers', () => {
    const s = S({});
    expect(weekLetterFor(s, '2026-11-30')).toBe('A');
    expect(weekLetterFor(s, '2026-12-04')).toBe('A'); // Friday, same week
    expect(weekLetterFor(s, '2026-12-06')).toBe('A'); // Sunday belongs to the week that started Monday
    expect(weekLetterFor(s, '2026-12-07')).toBe('B');
    expect(weekLetterFor(s, '2026-12-14')).toBe('A');
    expect(weekLetterFor(s, '2026-11-23')).toBe('B'); // before the reference
    expect(weekLetterFor(S({ reference_monday: '2026-12-02', reference_week: 'B' }), '2026-12-07')).toBe('A'); // reference given mid-week
    expect(weekLetterFor(weekScheduleSchema.parse({}), '2026-12-07')).toBeNull(); // single-week year
  });

  it('uses the right timetable for the actual date (Physics P1 in Week A, P3 in Week B)', () => {
    const s = S({});
    const phy = (d: string) => lessonsForDate([ttA, ttB], d, [], s).find((x) => x.subject_id === 'phy')?.rowLabel;
    expect(phy('2026-12-03')).toBe('P1');
    expect(phy('2026-12-10')).toBe('P3');
    expect(phy('2026-12-17')).toBe('P1');
    expect(timetableForDate([ttA, ttB], '2026-12-10', s)?.id).toBe('B');
    expect(nextLessonForSubject([ttA, ttB], 'phy', '2026-12-03T12:00', [], 45, s)).toMatchObject({ date: '2026-12-10', lesson: { rowLabel: 'P3' } });
  });

  it('a week with no Week B timetable yet shows no lessons instead of Week A lessons', () => {
    expect(lessonsForDate([ttA], '2026-12-10', [], S({}))).toEqual([]);
    expect(lessonsForDate([ttA], '2026-12-03', [], S({})).length).toBeGreaterThan(0);
  });

  it('an "every week" timetable still applies in both weeks; a week-tagged one wins when both exist', () => {
    const every = TT({ id: 'E', week: null, columns: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], cells: [] });
    expect(timetableForDate([every], '2026-12-10', S({}))?.id).toBe('E');
    expect(timetableForDate([every, ttB], '2026-12-10', S({}))?.id).toBe('B');
    // Single-week years ignore tags but prefer the untagged timetable.
    expect(timetableForDate([ttA, every], '2026-12-10', weekScheduleSchema.parse({}))?.id).toBe('E');
    expect(timetableForDate([ttB, ttA], '2026-12-10', weekScheduleSchema.parse({}))?.id).toBe('A');
  });

  it('holidays: "continue" keeps counting through a holiday week, "pause" does not count it', () => {
    const ev = [holiday('2026-12-07', '2026-12-11')]; // the whole week of Dec 7 is a holiday
    expect(weekLetterFor(S({ holidays: 'continue' }), '2026-12-14', ev)).toBe('A');
    expect(weekLetterFor(S({ holidays: 'pause' }), '2026-12-14', ev)).toBe('B');
    // A single holiday day doesn't stop the week from counting.
    expect(weekLetterFor(S({ holidays: 'pause' }), '2026-12-14', [holiday('2026-12-08', '2026-12-08')])).toBe('A');
    // Lessons are cancelled on holidays either way.
    expect(lessonsForDate([ttA, ttB], '2026-12-08', ev, S({}))).toEqual([]);
    // Counting backwards past a holiday week.
    expect(weekLetterFor(S({ holidays: 'pause', reference_monday: '2026-12-14', reference_week: 'B' }), '2026-11-30', ev)).toBe('A');
  });

  it('corrections: "this week only" and "from this week on" (when the school changes its schedule)', () => {
    const only = S({ overrides: [{ week_start: '2026-12-09', week: 'A', scope: 'only' }] });
    expect(weekLetterFor(only, '2026-12-10')).toBe('A');
    expect(weekLetterFor(only, '2026-12-17')).toBe('A'); // following weeks continue the normal rotation
    const from = S({ overrides: [{ week_start: '2026-12-07', week: 'A', scope: 'from' }] });
    expect(weekLetterFor(from, '2026-12-10')).toBe('A');
    expect(weekLetterFor(from, '2026-12-17')).toBe('B');
    expect(weekLetterFor(from, '2026-12-03')).toBe('A'); // weeks before the correction keep the original count
  });

  it('exam / special timetables replace the A/B timetable inside their dates', () => {
    const exam = TT({ id: 'X', kind: 'exam', valid_from: '2026-12-14', valid_to: '2026-12-18', columns: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], cells: [] });
    expect(timetableForDate([ttA, ttB, exam], '2026-12-17', S({}))?.id).toBe('X');
    expect(timetableForDate([ttA, ttB, exam], '2026-12-21', S({}))?.id).toBe('B');
  });

  it('the legacy 2.0.0 layout (A and B days as ten columns of one timetable) keeps working', () => {
    const ab = TT({ id: 'legacy', columns: ['MonA', 'TueA', 'WedA', 'ThuA', 'FriA', 'MonB', 'TueB', 'WedB', 'ThuB', 'FriB'], rotation: { mode: 'week_ab', weekdays: [1, 2, 3, 4, 5, 1, 2, 3, 4, 5], anchor_date: '2026-11-30' } });
    expect(columnForDate(ab, '2026-12-10')).toBe(8);
    expect(timetableForDate([ab], '2026-12-10', weekScheduleSchema.parse({}))?.id).toBe('legacy');
  });
});
