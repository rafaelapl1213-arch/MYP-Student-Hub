import { describe, it, expect } from 'vitest';
import { timeBlockSchema, weekScheduleSchema, timetableSchema, eventSchema } from '../shared/schema';
import { blockOccurrences, editOccurrence, deleteOccurrence, unavailable, freeWindows } from '../shared/blocks';

const base = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
const B = (o: any) => timeBlockSchema.parse({ id: 'b1', ...base, title: 'Football', start_time: '15:30', end_time: '17:00', start_date: '2026-12-07', ...o });
const schedule = weekScheduleSchema.parse({ mode: 'ab', reference_monday: '2026-12-07', reference_week: 'B' });
const dates = (bs: any[], from = '2026-12-07', to = '2026-12-21') => blockOccurrences(bs, from, to, schedule).map((o) => o.start);

describe('time blocks', () => {
  it('selected days, weekdays and weekends', () => {
    expect(dates([B({ repeat: 'days', days: [2, 4] })], '2026-12-07', '2026-12-14')).toEqual(['2026-12-08T15:30', '2026-12-10T15:30']);
    expect(dates([B({ repeat: 'weekdays' })], '2026-12-07', '2026-12-14').length).toBe(5);
    expect(dates([B({ repeat: 'weekends' })], '2026-12-07', '2026-12-14')).toEqual(['2026-12-12T15:30', '2026-12-13T15:30']);
    expect(dates([B({ repeat: 'none' })])).toEqual(['2026-12-07T15:30']);
  });
  it('only in Week A or Week B', () => {
    expect(dates([B({ repeat: 'days', days: [1], week: 'B' })], '2026-12-07', '2027-01-04')).toEqual(['2026-12-07T15:30', '2026-12-21T15:30']);
    expect(dates([B({ repeat: 'days', days: [1], week: 'A' })], '2026-12-07', '2027-01-04')).toEqual(['2026-12-14T15:30', '2026-12-28T15:30']);
  });
  it('every 3 weeks and until', () => {
    expect(dates([B({ repeat: 'days', days: [1], interval_weeks: 3 })], '2026-12-07', '2027-01-20')).toEqual(['2026-12-07T15:30', '2026-12-28T15:30', '2027-01-18T15:30']);
    expect(dates([B({ repeat: 'daily', until: '2026-12-09' })]).length).toBe(3);
  });
  it('crossing midnight', () => {
    const [o] = blockOccurrences([B({ title: 'Sleep', start_time: '22:30', end_time: '06:30' })], '2026-12-07', '2026-12-08');
    expect([o.start, o.end]).toEqual(['2026-12-07T22:30', '2026-12-08T06:30']);
  });
  it('edit or delete one occurrence leaves the series unchanged', () => {
    const b = B({ repeat: 'days', days: [2, 4] });
    const moved = { ...b, ...editOccurrence(b, '2026-12-08', { date: '2026-12-09', start_time: '16:00', end_time: '17:30' }) };
    const occ = blockOccurrences([moved], '2026-12-07', '2026-12-14');
    expect(occ.map((o) => [o.id, o.start, o.end])).toEqual([['b1:2026-12-08', '2026-12-09T16:00', '2026-12-09T17:30'], ['b1:2026-12-10', '2026-12-10T15:30', '2026-12-10T17:00']]);
    const del = { ...moved, ...deleteOccurrence(moved, '2026-12-10') };
    expect(blockOccurrences([del], '2026-12-07', '2026-12-18').map((o) => o.seriesDate)).toEqual(['2026-12-08', '2026-12-15', '2026-12-17']);
    expect(del.overrides.length).toBe(1);
  });
});

describe('availability for planning', () => {
  const tt = timetableSchema.parse({ id: 't', ...base, name: 'B', week: 'B', confirmed: true, columns: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], rows: [{ id: 'r', label: 'P1', start: '07:00', end: '14:30', kind: 'lesson' }], cells: [0, 1, 2, 3, 4].map((col) => ({ col, row: 0, label: 'x' })) });
  const ev = eventSchema.parse({ id: 'e', ...base, title: 'Dentist', start: '2026-12-07T17:30', end: '2026-12-07T18:15' });
  const busy = unavailable('2026-12-07', {
    wake: '06:00', bed: '22:00', timetables: [tt], schedule, events: [ev],
    blocks: [B({ repeat: 'days', days: [1] }), B({ id: 'b2', title: 'Free reading', availability: 'study', start_time: '19:00', end_time: '20:00', repeat: 'daily' })],
    sessions: [{ start: '2026-12-07T20:00', end: '2026-12-07T20:45', status: 'planned' }],
  });
  it('excludes sleep, school, events, busy blocks and planned sessions; study blocks stay free', () => {
    expect(freeWindows('2026-12-07', busy, 25)).toEqual([{ start: '06:00', end: '07:00' }, { start: '14:30', end: '15:30' }, { start: '17:00', end: '17:30' }, { start: '18:15', end: '20:00' }, { start: '20:45', end: '22:00' }]);
  });
  it('an exam session set to replace lessons frees the school hours', () => {
    const ex = eventSchema.parse({ id: 'x', ...base, title: 'Mocks', kind: 'exam_session', all_day: true, exam_display: 'instead', start: '2026-12-07T00:00', end: '2026-12-11T23:59' });
    const b2 = unavailable('2026-12-07', { wake: '06:00', bed: '22:00', timetables: [tt], schedule, events: [ex], exams: [{ date: '2026-12-07', time: '08:00', duration_minutes: 90 }] });
    expect(freeWindows('2026-12-07', b2)).toEqual([{ start: '06:00', end: '08:00' }, { start: '09:30', end: '22:00' }]);
  });
});

import { generatePlan } from '../shared/planner';
import { defaultSettings, assignmentSchema } from '../shared/schema';
describe('planner respects availability', () => {
  it('suggested sessions avoid busy blocks, school and sleep, and are only suggestions', () => {
    const study = { ...defaultSettings().study, days: [0, 1, 2, 3, 4, 5, 6], windows: {}, default_window: { start: '05:00', end: '23:30' } };
    const tt = timetableSchema.parse({ id: 't', ...base, name: 'B', confirmed: true, columns: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], rows: [{ id: 'r', label: 'P1', start: '07:00', end: '14:30', kind: 'lesson' }], cells: [0, 1, 2, 3, 4].map((col) => ({ col, row: 0, label: 'x' })) });
    const a = assignmentSchema.parse({ id: 'a', ...base, title: 'Essay', due_date: '2026-12-10', estimated_minutes: 600, status: 'todo' });
    const p = generatePlan({ now: '2026-12-07T06:00', assignments: [a], exams: [], sessions: [], events: [], study, horizonDays: 3,
      avail: { wake: '06:30', bed: '21:30', timetables: [tt], schedule, blocks: [B({ repeat: 'daily', start_time: '15:30', end_time: '17:00' })] } });
    expect(p.blocks.length).toBeGreaterThan(0);
    for (const b of p.blocks) {
      const s = b.start.slice(11), e = b.end.slice(11);
      const wd = new Date(b.start.slice(0, 10) + 'T00:00:00Z').getUTCDay();
      expect(s >= '06:30' && e <= '21:30').toBe(true);
      expect(e <= '15:30' || s >= '17:00').toBe(true);
      if (wd >= 1 && wd <= 5) expect(e <= '07:00' || s >= '14:30').toBe(true);
    }
  });
});
