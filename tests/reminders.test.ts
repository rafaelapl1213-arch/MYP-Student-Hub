import { describe, it, expect } from 'vitest';
import { buildReminders, evaluateReminders, adjustForQuietHours, inQuietHours, offsetsForAssignment, isPaused, GRACE_MS } from '../shared/reminders';
import { assignmentSchema, eventSchema, examSchema, studySessionSchema, defaultSettings, mergeSettings } from '../shared/schema';
import { zonedToUtc } from '../shared/dates';

const TZ = 'Europe/Madrid';
const base = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
const settings = mergeSettings(defaultSettings(), { notifications: { quiet_enabled: false, daily_enabled: false, weekly_enabled: false, overdue_enabled: false } });
const data = (o: any = {}) => ({ assignments: [], exams: [], events: [], sessions: [], subjectName: () => 'Chemistry', ...o });
const A = (o: any) => assignmentSchema.parse({ id: 'a1', ...base, title: 'Lab report', ...o });
const at = (d: string, t: string) => zonedToUtc(d, t, TZ);

describe('reminder generation', () => {
  it('homework gets 2 days and 1 day before by default (2.0.1), in the student time zone', () => {
    const r = buildReminders(data({ assignments: [A({ due_date: '2026-03-10', due_time: '08:00' })] }), settings, TZ, at('2026-03-01', '00:00'), at('2026-03-11', '00:00'));
    expect(r.map((x) => x.fireAt)).toEqual([at('2026-03-08', '08:00'), at('2026-03-09', '08:00')]);
    expect(r[0].title).toMatch(/due in 2 days/);
    expect(r[0].body).toMatch(/Chemistry/);
  });
  it('assessment/project/exam use 7, 3 and 1 day before', () => {
    expect(offsetsForAssignment(A({ type: 'project' }), settings)).toEqual([10080, 4320, 1440]);
    expect(offsetsForAssignment(A({ type: 'test' }), settings)).toEqual([10080, 4320, 1440]);
    const ex = examSchema.parse({ id: 'e', ...base, title: 'Maths', date: '2026-05-20', time: '09:00' });
    const r = buildReminders(data({ exams: [ex] }), settings, TZ, at('2026-05-01', '00:00'), at('2026-05-21', '00:00'));
    expect(r).toHaveLength(3);
  });
  it('2.2.0: an assessment linked to an exam is reminded once (through the exam), not twice', () => {
    const a = A({ id: 'a-maths', title: 'Maths exam', type: 'test', due_date: '2026-05-20' });
    const ex = examSchema.parse({ id: 'e', ...base, title: 'Mathematics Paper 1', date: '2026-05-20', time: '09:00', assignment_id: 'a-maths' });
    const r = buildReminders(data({ assignments: [a], exams: [ex] }), settings, TZ, at('2026-05-01', '00:00'), at('2026-05-21', '00:00'));
    expect(r.map((x) => x.refType)).toEqual(['exam', 'exam', 'exam']);
    const alone = buildReminders(data({ assignments: [a], exams: [{ ...ex, assignment_id: null }] }), settings, TZ, at('2026-05-01', '00:00'), at('2026-05-21', '00:00'));
    expect(alone.filter((x) => x.refType === 'assignment')).toHaveLength(3);
  });
  it('supports per-assignment and custom absolute reminders', () => {
    const r = buildReminders(data({ assignments: [A({ due_date: '2026-03-10', due_time: '08:00', reminder_offsets: [60], custom_reminder_at: '2026-03-05T18:00' })] }), settings, TZ, at('2026-03-01', '00:00'), at('2026-03-11', '00:00'));
    expect(r.map((x) => x.fireAt)).toEqual([at('2026-03-05', '18:00'), at('2026-03-10', '07:00')]);
  });
  it('skips completed and archived work', () => {
    const r = buildReminders(data({ assignments: [A({ due_date: '2026-03-10', status: 'done' }), A({ id: 'a2', due_date: '2026-03-10', archived: true })] }), settings, TZ, 0, at('2027-01-01', '00:00'));
    expect(r).toHaveLength(0);
  });
  it('changing a deadline creates new keys (old reminders never fire)', () => {
    const r1 = buildReminders(data({ assignments: [A({ due_date: '2026-03-10' })] }), settings, TZ, 0, at('2027-01-01', '00:00'));
    const r2 = buildReminders(data({ assignments: [A({ due_date: '2026-03-12' })] }), settings, TZ, 0, at('2027-01-01', '00:00'));
    expect(r1.map((x) => x.key).some((k) => r2.map((y) => y.key).includes(k))).toBe(false);
  });
  it('expands recurring events and planned study sessions', () => {
    const ev = eventSchema.parse({ id: 'ev', ...base, title: 'Football', start: '2026-03-02T17:00', end: '2026-03-02T18:00', recurrence: 'weekly' });
    const ss = studySessionSchema.parse({ id: 'ss', ...base, title: 'Revise', start: '2026-03-03T16:00', end: '2026-03-03T17:00' });
    const r = buildReminders(data({ events: [ev], sessions: [ss] }), settings, TZ, at('2026-03-01', '00:00'), at('2026-03-17', '00:00'));
    expect(r.filter((x) => x.refType === 'event')).toHaveLength(3);
    expect(r.filter((x) => x.refType === 'study_session')).toHaveLength(1);
  });
  it('daily, overdue and weekly digests', () => {
    const s = mergeSettings(defaultSettings(), { notifications: { quiet_enabled: false } });
    const r = buildReminders(data({ assignments: [A({ due_date: '2026-03-01' })] }), s, TZ, at('2026-03-08', '00:00'), at('2026-03-08', '23:59'));
    expect(r.map((x) => x.refType).sort()).toEqual(['daily', 'overdue', 'weekly']); // 2026-03-08 is a Sunday
  });
});

describe('quiet hours', () => {
  it('handles windows crossing midnight', () => {
    expect(inQuietHours(23 * 60, '22:00', '07:00')).toBe(true);
    expect(inQuietHours(6 * 60 + 59, '22:00', '07:00')).toBe(true);
    expect(inQuietHours(7 * 60, '22:00', '07:00')).toBe(false);
    expect(inQuietHours(13 * 60, '12:00', '14:00')).toBe(true);
  });
  it('defers reminders to the end of quiet hours', () => {
    const s = defaultSettings();
    expect(adjustForQuietHours(at('2026-03-09', '23:30'), s, TZ)).toBe(at('2026-03-10', '07:00'));
    expect(adjustForQuietHours(at('2026-03-10', '05:00'), s, TZ)).toBe(at('2026-03-10', '07:00'));
    expect(adjustForQuietHours(at('2026-03-10', '12:00'), s, TZ)).toBe(at('2026-03-10', '12:00'));
  });
});

describe('scheduling decisions', () => {
  const c = (key: string, fireAt: number, since?: number) => ({ key, fireAt, originalFireAt: fireAt, title: key, body: '', refType: 'assignment' as const, refId: null, kind: 'homework', since });
  const now = at('2026-03-10', '12:00');
  it('fires due reminders once, reports missed ones, ignores future ones', () => {
    const cands = [c('due', now - 60000), c('old', now - GRACE_MS - 60000, 0), c('future', now + 60000)];
    const r = evaluateReminders(now, cands, new Map());
    expect(r.fire.map((x) => x.key)).toEqual(['due']);
    expect(r.missed.map((x) => x.key)).toEqual(['old']);
    const again = evaluateReminders(now, cands, new Map([['due', { status: 'fired', snooze_until: null }], ['old', { status: 'missed', snooze_until: null }]]));
    expect(again.fire).toHaveLength(0);
    expect(again.missed).toHaveLength(0);
  });
  it('does not report reminders that predate the record as missed', () => {
    const r = evaluateReminders(now, [c('stale', now - 86400000, now - 3600000)], new Map());
    expect(r.missed).toHaveLength(0);
    expect(r.stale).toHaveLength(1);
  });
  it('re-fires snoozed reminders when the snooze ends', () => {
    const log = new Map([['s', { status: 'snoozed' as const, snooze_until: now - 1 }], ['t', { status: 'snoozed' as const, snooze_until: now + 60000 }]]);
    expect(evaluateReminders(now, [], log).resnooze).toEqual(['s']);
  });
  it('pause and disable', () => {
    expect(isPaused(mergeSettings(defaultSettings(), { notifications: { paused_until: new Date(now + 1000).toISOString() } }), now)).toBe(true);
    expect(isPaused(mergeSettings(defaultSettings(), { notifications: { enabled: false } }), now)).toBe(true);
    expect(isPaused(defaultSettings(), now)).toBe(false);
  });
});
