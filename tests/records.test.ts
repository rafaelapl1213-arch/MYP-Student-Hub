import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppDatabase } from '../electron/db';
import { collectItems, filterItems, conflictsWith, changeType, undoChangeType, changeTypeWarning, reminderOccurrences, assignmentCategory, type Store } from '../shared/records';
import { buildReminders, soundCategory } from '../shared/reminders';
import { predictSubject, cumulativeGpa } from '../shared/grading';
import { defaultSettings } from '../shared/schema';
import { highlightsForDate, lessonsForDate } from '../shared/timetable';

let db: AppDatabase;
const store = (): Store => ({ get: (t, id) => db.get(t as any, id), create: (t, r) => db.create(t as any, r), update: (t, id, p) => db.update(t as any, id, p), remove: (t, id) => db.remove(t as any, id) });
beforeEach(async () => {
  db = await AppDatabase.open(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'myp rec ñ ')), 'db.sqlite'));
});
const all = () => ({ assignments: db.list('assignments') as any, events: db.list('events') as any, reminders: db.list('reminders') as any });

describe('separate record types', () => {
  it('meetings need only a free title, date and time — no subject, criteria, classification or format', () => {
    const m = db.create('events', { title: 'Coffee with Lucía about the student council', kind: 'meeting', start: '2026-12-12T10:00', end: '2026-12-12T10:30' }) as any;
    expect(m).toMatchObject({ subject_id: null, project: null, status: 'scheduled' });
    expect('criteria' in m || 'classification' in m || 'format' in m).toBe(false);
    const items = collectItems(all(), '2026-12-01', '2026-12-31');
    expect(items).toEqual([expect.objectContaining({ cat: 'meeting', title: 'Coffee with Lucía about the student council', date: '2026-12-12', time: '10:00', endTime: '10:30' })]);
  });

  it('views and filters separate the categories', () => {
    db.create('assignments', { title: 'Essay', item_type: 'assignment', due_date: '2026-12-03', classification: 'summative' });
    db.create('assignments', { title: 'Buy calculator', item_type: 'task', due_date: '2026-12-04' });
    db.create('assignments', { title: 'Unit test', item_type: 'assessment', due_date: '2026-12-10', classification: 'summative', format: 'test' });
    db.create('events', { title: 'Science fair', kind: 'school', start: '2026-12-04T00:00', end: '2026-12-04T23:59', all_day: true });
    db.create('events', { title: 'Supervisor', kind: 'supervisor_meeting', start: '2026-12-04T12:10', end: '2026-12-04T12:25' });
    db.create('reminders', { title: 'Bring lab coat', at: '2026-12-04T07:15' });
    const items = collectItems(all(), '2026-11-01', '2027-01-31');
    const titles = (f: any, v: any) => filterItems(items, f, v, '2026-12-04', '13:00').map((i) => i.title);
    expect(titles('all', 'today')).toEqual(['Buy calculator', 'Science fair', 'Bring lab coat', 'Supervisor']);
    expect(titles('meeting', 'today')).toEqual(['Supervisor']);
    expect(titles('all', 'overdue')).toEqual(['Essay']);
    expect(titles('assessment', 'upcoming')).toEqual(['Unit test']);
    expect(titles('reminder', 'week')).toEqual(['Bring lab coat']);
    // Date-only items are all-day, never forced into a period.
    expect(items.find((i) => i.title === 'Buy calculator')).toMatchObject({ allDay: true, time: null });
  });

  it('overlaps are reported as warnings, including intentional double bookings', () => {
    db.create('events', { title: 'Club', kind: 'club', start: '2026-12-04T15:00', end: '2026-12-04T16:00' });
    db.create('events', { title: 'Council', kind: 'meeting', start: '2026-12-04T15:30', end: '2026-12-04T16:15' });
    const items = collectItems(all(), '2026-12-01', '2026-12-31');
    expect(conflictsWith(items, '2026-12-04', '15:45', '16:30').map((i) => i.title).sort()).toEqual(['Club', 'Council']);
    expect(conflictsWith(items, '2026-12-04', '16:15', '17:00')).toEqual([]);
    // Saving a conflicting meeting still works.
    expect(db.create('events', { title: 'Overlap ok', kind: 'meeting', start: '2026-12-04T15:10', end: '2026-12-04T15:20' })).toBeTruthy();
  });

  it('reminder repeats', () => {
    const r = { at: '2026-12-01T07:00', repeat: 'weekdays', repeat_until: '2026-12-08', status: 'active' } as any;
    expect(reminderOccurrences(r, '2026-12-01', '2026-12-31')).toEqual(['2026-12-01T07:00', '2026-12-02T07:00', '2026-12-03T07:00', '2026-12-04T07:00', '2026-12-07T07:00', '2026-12-08T07:00']);
    expect(reminderOccurrences({ ...r, repeat: 'monthly', repeat_until: null }, '2026-12-01', '2027-02-28')).toEqual(['2026-12-01T07:00', '2027-01-01T07:00', '2027-02-01T07:00']);
  });
});

describe('Change type', () => {
  it('assignment → meeting → undo restores the original exactly; nothing is deleted on the way', async () => {
    const a = db.create('assignments', { title: 'Meeting with Personal Project supervisor', due_date: '2026-12-11', due_time: '12:10', classification: 'unclassified', type: 'other' }) as any;
    const before = db.get('assignments', a.id);
    const to = await changeType(store(), { table: 'assignments', id: a.id }, 'meeting');
    expect(to.table).toBe('events');
    expect(db.get('events', to.id)).toMatchObject({ kind: 'meeting', start: '2026-12-11T12:10', end: '2026-12-11T13:10', converted_from: { table: 'assignments', id: a.id } });
    expect(db.get('assignments', a.id)).toMatchObject({ archived: true, converted_to: { table: 'events', id: to.id } });
    expect(collectItems(all(), '2026-12-01', '2026-12-31').map((i) => i.cat)).toEqual(['meeting']);
    const back = await undoChangeType(store(), to);
    expect(back).toEqual({ table: 'assignments', id: a.id });
    expect(db.get('events', to.id)).toBeNull();
    const { updated_at: _u, ...restored } = db.get('assignments', a.id) as any;
    const { updated_at: _b, ...orig } = before as any;
    expect(restored).toEqual(orig);
  });
  it('assignment → task and reminder → task are reversible; task → event', async () => {
    const a = db.create('assignments', { title: 'Print notes', item_type: 'assignment' }) as any;
    await changeType(store(), { table: 'assignments', id: a.id }, 'task');
    expect(assignmentCategory(db.get('assignments', a.id) as any)).toBe('task');
    await undoChangeType(store(), { table: 'assignments', id: a.id });
    expect((db.get('assignments', a.id) as any).item_type).toBe('assignment');
    const r = db.create('reminders', { title: 'Email Ms Rivera', at: '2026-12-05T09:00' }) as any;
    const t = await changeType(store(), { table: 'reminders', id: r.id }, 'task');
    expect(db.get('assignments', t.id)).toMatchObject({ item_type: 'task', due_date: '2026-12-05', due_time: '09:00' });
    const e = await changeType(store(), t, 'event');
    expect(db.get('events', e.id)).toMatchObject({ kind: 'event', start: '2026-12-05T09:00' });
  });
  it('warns when grades are linked or the item was summative/formative', () => {
    expect(changeTypeWarning({ table: 'assignments', id: 'x', classification: 'summative' }, 'meeting', 1)).toMatch(/1 recorded grade is linked/);
    expect(changeTypeWarning({ table: 'assignments', id: 'x', classification: 'formative' }, 'task', 0)).toMatch(/formative/);
    expect(changeTypeWarning({ table: 'assignments', id: 'x', classification: 'unclassified' }, 'task', 0)).toBeNull();
    expect(changeTypeWarning({ table: 'events', id: 'x' }, 'assessment', 0)).toBeNull();
  });
});

describe('non-academic records never affect grades', () => {
  it('tasks, meetings, events and reminders leave MYP / MINED / GPA estimates identical', () => {
    const s = db.create('subjects', { name: 'Physics' }) as any;
    db.create('assessments', { subject_id: s.id, title: 'Test', date: '2026-11-01', classification: 'summative', levels: { A: 7, B: 7, C: 7, D: 6 } });
    const opts = { method: 'mean' as const, includeUnclassified: true, includeFormativeSupport: true };
    const before = predictSubject(db.list('assessments') as any, s, opts);
    const gpaBefore = cumulativeGpa(db.list('reports') as any, db.list('academic_years') as any, () => 1);
    db.create('assignments', { title: 'Task with a subject', item_type: 'task', subject_id: s.id, classification: 'summative' });
    db.create('events', { title: 'Grade discussion', kind: 'teacher_meeting', subject_id: s.id, start: '2026-12-04T12:10', end: '2026-12-04T12:25' });
    db.create('reminders', { title: 'Ask about Criterion D', subject_id: s.id, at: '2026-12-04T08:00' });
    expect(predictSubject(db.list('assessments') as any, s, opts)).toEqual(before);
    expect(cumulativeGpa(db.list('reports') as any, db.list('academic_years') as any, () => 1)).toEqual(gpaBefore);
  });
});

describe('notifications per category', () => {
  const tz = 'UTC';
  const from = Date.parse('2026-12-04T00:00:00Z');
  const to = Date.parse('2026-12-06T00:00:00Z');
  it('meetings use 60/30/10 minutes, reminders fire at their time, cancelled and converted items stay silent', () => {
    const s = defaultSettings();
    s.notifications.daily_enabled = false; s.notifications.weekly_enabled = false; s.notifications.overdue_enabled = false; s.notifications.quiet_enabled = false;
    db.create('events', { title: 'Council', kind: 'meeting', start: '2026-12-04T15:00', end: '2026-12-04T15:45' });
    db.create('events', { title: 'Cancelled club', kind: 'club', status: 'cancelled', start: '2026-12-04T16:00', end: '2026-12-04T17:00' });
    db.create('reminders', { title: 'Bring lab coat', at: '2026-12-05T07:15' });
    db.create('reminders', { title: 'Done already', at: '2026-12-05T07:30', status: 'done' });
    const c = buildReminders({ ...all(), exams: [], sessions: [], subjectName: () => '' }, s, tz, from, to);
    expect(c.map((x) => [x.kind, x.title])).toEqual([
      ['meeting', 'Council starts in 1 hour'], ['meeting', 'Council starts in 30 minutes'], ['meeting', 'Council starts in 10 minutes'], ['reminder', 'Bring lab coat'],
    ]);
    expect(c.map((x) => soundCategory(x.kind))).toEqual(['meeting', 'meeting', 'meeting', 'reminder']);
  });
  it('assignment defaults are 2 days and 1 day for new installs; existing saved choices are kept', () => {
    expect(defaultSettings().notifications.homework).toEqual([2880, 1440]);
    db.setSettings({ notifications: { homework: [1440, 180] } } as any);
    expect(db.getSettings().notifications.homework).toEqual([1440, 180]);
  });
});

describe('meetings overlay the timetable without replacing periods', () => {
  it('a lunch meeting keeps lunch and a second meeting in the same period is kept too', () => {
    const tt = db.create('timetables', { name: 'T', confirmed: true, columns: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], rows: [{ id: 'r', label: 'Lunch', start: '12:00', end: '12:40', kind: 'lunch' }], cells: [4].map((col) => ({ col, row: 0, kind: 'lunch', label: 'Lunch' })) }) as any;
    db.create('events', { title: 'PP supervisor', kind: 'supervisor_meeting', start: '2026-12-04T12:10', end: '2026-12-04T12:25' });
    db.create('events', { title: 'Council chat', kind: 'meeting', start: '2026-12-04T12:25', end: '2026-12-04T12:35' });
    const lessons = lessonsForDate([tt], '2026-12-04', db.list('events') as any);
    expect(lessons.map((l) => l.label)).toEqual(['Lunch']);
    const h = highlightsForDate(lessons, '2026-12-04', [], db.list('events') as any);
    expect([...h.map.values()].flat().map((x) => x.title).sort()).toEqual(['Council chat', 'PP supervisor']);
    // Next Friday's lunch is not highlighted.
    expect([...highlightsForDate(lessonsForDate([tt], '2026-12-11', db.list('events') as any), '2026-12-11', [], db.list('events') as any).map.values()].flat()).toEqual([]);
  });
});
