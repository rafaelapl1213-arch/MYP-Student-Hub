import { describe, it, expect } from 'vitest';
import { review, dueCards, deckProgress } from '../shared/srs';
import * as T from '../shared/timer';
import { exportIcs, parseIcs } from '../shared/ics';
import { expandRecurring } from '../shared/recurrence';
import { answer, detectIntent, recommendations } from '../shared/insights';
import { filterAssignments, sortAssignments } from '../shared/filters';
import { assignmentSchema, assessmentSchema, subjectSchema, eventSchema, defaultSettings } from '../shared/schema';

const base = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };

describe('spaced repetition', () => {
  it('follows SM-2 style intervals', () => {
    let c = { ease: 2.5, interval: 0, reps: 0, lapses: 0 };
    const r1 = review(c, 2, '2026-01-01');
    expect(r1).toMatchObject({ interval: 1, reps: 1, due: '2026-01-02' });
    const r2 = review(r1, 2, '2026-01-02');
    expect(r2.interval).toBe(6);
    const r3 = review(r2, 2, '2026-01-08');
    expect(r3.interval).toBe(15);
    const lapse = review(r3, 0, '2026-01-23');
    expect(lapse).toMatchObject({ interval: 0, reps: 0, lapses: 1, due: '2026-01-23' });
    expect(lapse.ease).toBeCloseTo(2.3);
    expect(review({ ...c, ease: 1.3 }, 0, '2026-01-01').ease).toBe(1.3);
  });
  it('due cards and progress', () => {
    expect(dueCards([{ due: '2026-01-01' }, { due: '2026-01-05' }], '2026-01-02')).toHaveLength(1);
    expect(deckProgress([{ reps: 0, interval: 0 }, { reps: 3, interval: 30 }])).toEqual({ total: 2, learned: 1, mature: 1, pct: 50 });
  });
});

describe('focus timer', () => {
  const cfg = { focus: 25, short_break: 5, long_break: 15, long_every: 4 };
  it('stays exact across pauses and long gaps (sleep)', () => {
    let s = T.initialTimer(cfg);
    s = T.start(s, 0);
    s = T.pause(s, 10 * 60000);
    expect(T.remaining(s, 99999999)).toBe(15 * 60000);
    s = T.start(s, 20 * 60000);
    expect(T.remaining(s, 30 * 60000)).toBe(5 * 60000);
    const r = T.tick(s, 10 * 3600000, cfg); // computer slept for hours
    expect(r.finished).toBe('focus');
    expect(r.state.phase).toBe('short_break');
    expect(r.state.completedFocus).toBe(1);
  });
  it('inserts a long break every N focus sessions', () => {
    let s = { ...T.initialTimer(cfg), completedFocus: 3 };
    expect(T.nextPhase(s, cfg)).toBe('long_break');
    s = T.setPhase(s, 'short_break', cfg);
    expect(T.nextPhase(s, cfg)).toBe('focus');
  });
  it('auto-starts breaks when enabled', () => {
    const s = T.start(T.initialTimer(cfg), 0);
    expect(T.tick(s, 25 * 60000, cfg, true).state.running).toBe(true);
    expect(T.tick(s, 25 * 60000, cfg, false).state.running).toBe(false);
  });
});

describe('ICS', () => {
  it('round-trips events including all-day, weekly and escaping', () => {
    const tz = 'Europe/London';
    const ics = exportIcs(
      [
        { uid: '1', title: 'Test, with; chars', start: '2026-06-01T09:00', end: '2026-06-01T10:30', description: 'line1\nline2', location: 'Room 4' },
        { uid: '2', title: 'Sports day', start: '2026-06-02T00:00', end: '2026-06-02T23:59', allDay: true },
        { uid: '3', title: 'Club', start: '2026-06-03T16:00', end: '2026-06-03T17:00', weekly: true, until: '2026-07-01' },
      ],
      tz,
    );
    expect(ics).toContain('DTSTART:20260601T080000Z');
    expect(ics).toContain('SUMMARY:Test\\, with\; chars');
    const back = parseIcs(ics, tz);
    expect(back.skipped).toBe(0);
    expect(back.items[0]).toMatchObject({ title: 'Test, with; chars', start: '2026-06-01T09:00', end: '2026-06-01T10:30', description: 'line1\nline2', location: 'Room 4' });
    expect(back.items[1]).toMatchObject({ allDay: true, start: '2026-06-02T00:00', end: '2026-06-02T23:59' });
    expect(back.items[2]).toMatchObject({ weekly: true, until: '2026-07-01' });
  });
  it('parses TZID times, folded lines and converts zones', () => {
    const text = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;TZID=America/New_York:20260601T090000\r\nDTEND;TZID=America/New_York:20260601T100000\r\nSUMMARY:Long title that\r\n  continues\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:broken\r\nEND:VEVENT\r\nEND:VCALENDAR';
    const r = parseIcs(text, 'Europe/London');
    expect(r.items[0]).toMatchObject({ title: 'Long title that continues', start: '2026-06-01T14:00', end: '2026-06-01T15:00' });
    expect(r.skipped).toBe(1);
  });
});

describe('recurrence', () => {
  it('expands weekly items within a range and respects until', () => {
    const ev = eventSchema.parse({ id: 'e', ...base, title: 'x', start: '2026-01-05T17:00', end: '2026-01-05T18:00', recurrence: 'weekly', recurrence_until: '2026-01-26' });
    const occ = expandRecurring([ev], '2026-01-01T00:00', '2026-03-01T00:00');
    expect(occ.map((o) => o.start)).toEqual(['2026-01-05T17:00', '2026-01-12T17:00', '2026-01-19T17:00', '2026-01-26T17:00']);
    expect(occ[1].id).toBe('e@2026-01-12');
    expect(expandRecurring([ev], '2026-01-13T00:00', '2026-01-20T00:00')).toHaveLength(1);
  });
});

describe('offline assistant', () => {
  const chem = subjectSchema.parse({ id: 'c', ...base, name: 'Chemistry' });
  const maths = subjectSchema.parse({ id: 'm', ...base, name: 'Mathematics', target_grade: 7 });
  const d = {
    subjects: [chem, maths],
    assignments: [assignmentSchema.parse({ id: 'a', ...base, title: 'Late lab', subject_id: 'c', due_date: '2026-03-01', estimated_minutes: 60 }), assignmentSchema.parse({ id: 'b', ...base, title: 'Worksheet', subject_id: 'm', due_date: '2026-03-12', estimated_minutes: 30 })],
    assessments: [assessmentSchema.parse({ id: 'x', ...base, subject_id: 'm', title: 'T', date: '2026-02-01', levels: { A: 5, B: 3, C: 6, D: 6 } })],
    exams: [],
    sessions: [],
    events: [],
    focus: [],
  };
  const now = '2026-03-10T15:00';
  const s = defaultSettings();
  it('recognises the required questions', () => {
    expect(detectIntent('What should I work on today?')).toBe('today');
    expect(detectIntent('Which assignments are overdue?')).toBe('overdue');
    expect(detectIntent('What deadlines are approaching?')).toBe('deadlines');
    expect(detectIntent('How much work do I have this week?')).toBe('workload');
    expect(detectIntent('Which MYP criterion has my lowest recorded performance?')).toBe('lowest_criterion');
    expect(detectIntent('Which subject needs more attention?')).toBe('attention');
  });
  it('answers from real data', () => {
    expect(answer('Which assignments are overdue?', d, now, s).bullets?.[0]).toMatch(/Late lab/);
    expect(answer('Which MYP criterion has my lowest recorded performance?', d, now, s).text).toMatch(/Mathematics criterion B .* 3\/8/);
    expect(answer('When should I study Chemistry?', d, now, s).intent).toBe('when_study');
    expect(answer('Which subject needs more attention?', d, now, s).text).toMatch(/Mathematics|Chemistry/);
    expect(answer('What deadlines are approaching?', d, now, s).bullets?.[0]).toMatch(/Worksheet/);
    expect(answer('banana', d, now, s).intent).toBe('help');
  });
  it('recommendations only use recorded data', () => {
    const r = recommendations(d, now, s);
    expect(r[0].id).toBe('overdue');
    expect(recommendations({ ...d, assignments: [], assessments: [] }, now, s)).toEqual([]);
  });
});

describe('assignment search, filter and sort', () => {
  const list = [
    assignmentSchema.parse({ id: '1', ...base, title: 'Essay draft', subject_id: 'h', due_date: '2026-03-05', priority: 'low', notes: 'about Napoleon' }),
    assignmentSchema.parse({ id: '2', ...base, title: 'Lab', subject_id: 'c', due_date: '2026-03-03', priority: 'urgent', status: 'done' }),
    assignmentSchema.parse({ id: '3', ...base, title: 'Worksheet', subject_id: 'c', due_date: null, priority: 'high', subtasks: [{ id: 's', title: 'Question 4', done: false }] }),
    assignmentSchema.parse({ id: '4', ...base, title: 'Old', archived: true }),
  ];
  const f = { q: '', subject: '', status: '', type: '', priority: '', archived: false, overdueOnly: false };
  const now = '2026-03-04T10:00';
  it('filters', () => {
    expect(filterAssignments(list, { ...f, q: 'napoleon' }, now).map((a) => a.id)).toEqual(['1']);
    expect(filterAssignments(list, { ...f, q: 'question 4' }, now).map((a) => a.id)).toEqual(['3']);
    expect(filterAssignments(list, { ...f, subject: 'c', status: 'open' }, now).map((a) => a.id)).toEqual(['3']);
    expect(filterAssignments(list, { ...f, archived: true }, now).map((a) => a.id)).toEqual(['4']);
    expect(filterAssignments(list, { ...f, overdueOnly: true }, '2026-03-06T00:00').map((a) => a.id)).toEqual(['1']);
  });
  it('sorts', () => {
    expect(sortAssignments(list.slice(0, 3), 'due').map((a) => a.id)).toEqual(['2', '1', '3']);
    expect(sortAssignments(list.slice(0, 3), 'priority').map((a) => a.id)).toEqual(['2', '3', '1']);
    expect(sortAssignments(list.slice(0, 3), 'title').map((a) => a.id)).toEqual(['1', '2', '3']);
  });
});
