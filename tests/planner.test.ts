import { describe, it, expect } from 'vitest';
import { generatePlan, findConflicts, missedSessions, sessionsAfterDeadline, suggestSlot, workloadByDay, freeIntervals } from '../shared/planner';
import { assignmentSchema, examSchema, studySessionSchema, eventSchema, defaultSettings } from '../shared/schema';
import { wallMinutes } from '../shared/dates';

const base = { created_at: '', updated_at: '' };
const A = (o: any) => assignmentSchema.parse({ id: o.title, ...base, ...o });
const S = (o: any) => studySessionSchema.parse({ id: o.id ?? Math.random().toString(), ...base, title: 's', ...o });
const E = (o: any) => eventSchema.parse({ id: o.id ?? Math.random().toString(), ...base, title: 'e', ...o });
const study = { ...defaultSettings().study, days: [0, 1, 2, 3, 4, 5, 6], default_window: { start: '16:00', end: '19:00' }, session_minutes: 45, break_minutes: 10, max_daily_minutes: 150 };
const NOW = '2026-11-23T08:00'; // Monday
const mins = (b: { start: string; end: string }) => wallMinutes(b.end) - wallMinutes(b.start);

describe('study planner', () => {
  it('schedules all remaining work before each deadline inside study windows', () => {
    const assignments = [A({ title: 'Lab', due_date: '2026-11-25', estimated_minutes: 90, priority: 'high' }), A({ title: 'Essay', due_date: '2026-11-28', estimated_minutes: 180 })];
    const p = generatePlan({ now: NOW, assignments, exams: [], sessions: [], events: [], study, horizonDays: 7 });
    expect(p.unscheduled).toEqual([]);
    const lab = p.blocks.filter((b) => b.assignment_id === 'Lab');
    expect(lab.reduce((t, b) => t + mins(b), 0)).toBe(90);
    for (const b of lab) expect(b.end <= '2026-11-25T00:00').toBe(true); // no due time → finish the day before
    for (const b of p.blocks) {
      expect(b.start.slice(11) >= '16:00').toBe(true);
      expect(b.end.slice(11) <= '19:00').toBe(true);
      expect(b.reason.length).toBeGreaterThan(10);
    }
  });

  it('respects the daily maximum and study days', () => {
    const p = generatePlan({ now: NOW, assignments: [A({ title: 'Big', due_date: '2026-12-10', estimated_minutes: 2000 })], exams: [], sessions: [], events: [], study: { ...study, days: [1, 3] }, horizonDays: 14 });
    const perDay = new Map<string, number>();
    for (const b of p.blocks) perDay.set(b.start.slice(0, 10), (perDay.get(b.start.slice(0, 10)) ?? 0) + mins(b));
    for (const [d, m] of perDay) {
      expect(m).toBeLessThanOrEqual(150);
      expect([1, 3]).toContain(new Date(d + 'T00:00:00Z').getUTCDay());
    }
    expect(p.unscheduled[0].minutesShort).toBeGreaterThan(0);
  });

  it('gives a tight deadline priority over a heavier but later urgent task', () => {
    const assignments = [A({ title: 'Soon', due_date: '2026-11-24', estimated_minutes: 60 }), A({ title: 'Later', due_date: '2026-12-02', estimated_minutes: 240, priority: 'urgent' })];
    const p = generatePlan({ now: NOW, assignments, exams: [], sessions: [], events: [], study: { ...study, max_daily_minutes: 90 }, horizonDays: 10 });
    expect(p.unscheduled.find((u) => u.title === 'Soon')).toBeUndefined();
  });

  it('avoids events and existing sessions, and subtracts already-planned work', () => {
    const events = [E({ start: '2026-11-23T16:00', end: '2026-11-23T17:30' })];
    const sessions = [S({ id: 'x', assignment_id: 'Lab', start: '2026-11-23T17:30', end: '2026-11-23T18:15', status: 'planned' })];
    const p = generatePlan({ now: NOW, assignments: [A({ title: 'Lab', due_date: '2026-11-26', estimated_minutes: 90 })], exams: [], sessions, events, study, horizonDays: 5 });
    expect(p.blocks.reduce((t, b) => t + mins(b), 0)).toBe(45);
    const conflicts = findConflicts([...events.map((e) => ({ ...e })), ...sessions, ...p.blocks.map((b, i) => ({ id: 'b' + i, ...b }))]);
    expect(conflicts).toHaveLength(0);
  });

  it('schedules overdue work first and exam revision before the exam', () => {
    const exams = [examSchema.parse({ id: 'ex', ...base, title: 'Bio', date: '2026-11-27', time: '09:00', revision_minutes_goal: 120 })];
    const p = generatePlan({ now: NOW, assignments: [A({ title: 'Late', due_date: '2026-11-20', estimated_minutes: 30 })], exams, sessions: [], events: [], study, horizonDays: 7 });
    expect(p.blocks[0].assignment_id).toBe('Late');
    expect(p.blocks[0].reason).toMatch(/Overdue/);
    const rev = p.blocks.filter((b) => b.exam_id === 'ex');
    expect(rev.reduce((t, b) => t + mins(b), 0)).toBe(120);
    for (const b of rev) expect(b.end <= '2026-11-27T09:00').toBe(true);
  });

  it('never deletes: replaceAuto lists superseded planner sessions for confirmation', () => {
    const sessions = [S({ id: 'auto', source: 'planner', start: '2026-11-24T16:00', end: '2026-11-24T16:45' }), S({ id: 'mine', source: 'manual', start: '2026-11-24T17:00', end: '2026-11-24T17:45' })];
    const p = generatePlan({ now: NOW, assignments: [], exams: [], sessions, events: [], study, replaceAuto: true });
    expect(p.toCancel.map((s) => s.id)).toEqual(['auto']);
  });

  it('detects missed sessions, sessions after a changed deadline, and suggests a free slot', () => {
    const sessions = [S({ id: 'm', start: '2026-11-22T16:00', end: '2026-11-22T17:00' }), S({ id: 'late', assignment_id: 'Lab', start: '2026-11-27T16:00', end: '2026-11-27T17:00' })];
    expect(missedSessions(sessions, NOW).map((s) => s.id)).toEqual(['m']);
    expect(sessionsAfterDeadline(sessions, [A({ title: 'Lab', due_date: '2026-11-25' })]).map((s) => s.id)).toEqual(['late']);
    const slot = suggestSlot({ now: NOW, study, events: [E({ start: '2026-11-23T16:00', end: '2026-11-23T18:30' })], sessions }, 60, 'm');
    expect(slot).toEqual({ start: '2026-11-24T16:00', end: '2026-11-24T17:00' });
  });

  it('clips today’s window to the current time', () => {
    const d = freeIntervals({ now: '2026-11-23T17:02', study, events: [], sessions: [] }, '2026-11-23', 1, []);
    expect(d[0].intervals[0].s % 1440).toBe(17 * 60 + 5);
  });

  it('workload by day sums remaining estimates', () => {
    const w = workloadByDay([A({ title: 'a', due_date: '2026-11-24', estimated_minutes: 60, actual_minutes: 20 }), A({ title: 'b', due_date: '2026-11-24', estimated_minutes: 30, status: 'done' })], '2026-11-23', 3);
    expect(w[1]).toEqual({ date: '2026-11-24', minutes: 40, count: 1 });
  });
});
