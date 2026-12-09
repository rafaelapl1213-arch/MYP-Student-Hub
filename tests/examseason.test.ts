import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { timetableSchema, weekScheduleSchema } from '../shared/schema';
import { lessonsForDate, weekLetterFor } from '../shared/timetable';
import { parseSeasonText, classifyItem, seasonEvents, seasonOn, seasonDay, saveExamSeason, cancelExamSeason, itemRange, SeasonError } from '../shared/examseason';
import { AppDatabase } from '../electron/db';

const base = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', confirmed: true };
const rows = [{ id: 'r0', label: 'P1', start: '07:10', end: '08:00', kind: 'lesson' }];
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const mk = (week: 'A' | 'B') => timetableSchema.parse({ id: `tt${week}`, ...base, name: `Week ${week}`, week, rows, columns: days.map((d) => `${d} ${week}`), cells: days.map((d, i) => ({ col: i, row: 0, label: `${d.slice(0, 3)}-${week}` })) });
const tts = [mk('A'), mk('B')];
const ttsJson = JSON.stringify(tts);
// Week of Monday 11 Jan 2027 is Week A.
const schedule = weekScheduleSchema.parse({ mode: 'ab', reference_monday: '2027-01-11', reference_week: 'A', holidays: 'continue' });
const season = (o: any = {}) => ({ id: 's', name: 'January exams', kind: 'exam_season', status: 'planned', start_date: '2027-01-18', end_date: '2027-01-26', display_mode: 'replace', rotation: 'pause', schedule_items: [], ...o }) as any;

const DOC = `January Examinations 2027
Monday 18 January 2027
Mathematics Paper 1 08:00-09:30 Room Gym
Break 09:30-10:00
English 10:00-11:30 Room Gym
Lunch 11:30-12:15
Revision 12:15-14:00
Tuesday 19 January 2027
Physics 08:00 90 minutes Room Lab 2
Early dismissal 12:00
Thursday 21 January 2027 - No exams
Tuesday 26 January 2027
Spanish 08:00-10:00`;
const subjects = [{ id: 'm', name: 'Mathematics' }, { id: 'e', name: 'English' }, { id: 'p', name: 'Physics' }, { id: 's', name: 'Spanish' }];

describe('exam timetable parsing (Jan 18–26 2027 example)', () => {
  const items = parseSeasonText(DOC, subjects, '2026-12-07');
  it('extracts exams, breaks, lunch, revision, dismissal and a day without exams; several exams per day', () => {
    const brief = items.map((i) => [i.date, i.kind, i.start, i.end, i.subject_id]);
    expect(brief).toEqual([
      ['2027-01-18', 'exam', '08:00', '09:30', 'm'],
      ['2027-01-18', 'break', '09:30', '10:00', null],
      ['2027-01-18', 'exam', '10:00', '11:30', 'e'],
      ['2027-01-18', 'lunch', '11:30', '12:15', null],
      ['2027-01-18', 'revision', '12:15', '14:00', null],
      ['2027-01-19', 'exam', '08:00', '09:30', 'p'],
      ['2027-01-19', 'dismissal', '12:00', null, null],
      ['2027-01-21', 'free', null, null, null],
      ['2027-01-26', 'exam', '08:00', '10:00', 's'],
    ]);
    expect(items.find((i) => i.subject_id === 'p')!.room).toBe('Lab 2');
    expect(itemRange(items)).toEqual({ start: '2027-01-18', end: '2027-01-26' });
  });
  it('never invents a time that is not in the document', () => {
    const noTime = parseSeasonText('Monday 18 January 2027\nArt exam', subjects, '2026-12-07');
    expect(noTime.every((i) => i.start === null && i.end === null)).toBe(true);
  });
  it('classifies Spanish keywords', () => {
    expect(['Receso', 'Almuerzo', 'Repaso', 'Salida temprana', 'Sin exámenes', 'Biología'].map(classifyItem)).toEqual(['break', 'lunch', 'revision', 'dismissal', 'free', 'exam']);
  });
});

describe('season display: replace lessons Jan 18–26, Week A/B returns on Jan 27', () => {
  it('replace mode hides lessons only inside the season; rotation interrupted', () => {
    const ev = seasonEvents([season()]);
    expect(lessonsForDate(tts, '2027-01-15', ev, schedule)[0].label).toBe('Fri-A');
    for (const d of ['2027-01-18', '2027-01-21', '2027-01-26']) expect(lessonsForDate(tts, d, ev, schedule)).toEqual([]);
    // The paused week of 18 Jan does not count: the week after Week A is Week B.
    expect(lessonsForDate(tts, '2027-01-27', ev, schedule)[0].label).toBe('Wed-B');
    expect(weekLetterFor(schedule, '2027-02-01', ev)).toBe('A');
    expect(JSON.stringify(tts)).toBe(ttsJson); // the A/B timetables are never modified
  });
  it('rotation "continue" keeps counting through the season', () => {
    const ev = seasonEvents([season({ rotation: 'continue' })]);
    expect(lessonsForDate(tts, '2027-01-27', ev, schedule)[0].label).toBe('Wed-A');
  });
  it('rotation pause also works when holidays pause the rotation', () => {
    const s2 = weekScheduleSchema.parse({ ...schedule, holidays: 'pause' });
    expect(lessonsForDate(tts, '2027-01-27', seasonEvents([season()]), s2)[0].label).toBe('Wed-B');
    expect(lessonsForDate(tts, '2027-01-27', seasonEvents([season({ rotation: 'continue' })]), s2)[0].label).toBe('Wed-A');
  });
  it('alongside mode keeps lessons; a cancelled season has no effect', () => {
    expect(lessonsForDate(tts, '2027-01-18', seasonEvents([season({ display_mode: 'alongside' })]), schedule)).toHaveLength(1);
    expect(seasonEvents([season({ status: 'cancelled' })])).toEqual([]);
    expect(lessonsForDate(tts, '2027-01-18', seasonEvents([season({ status: 'cancelled' })]), schedule)[0].label).toBe('Mon-B');
  });
  it('seasonOn / seasonDay find the schedule of a day', () => {
    const s = season({ schedule_items: [{ id: '1', date: '2027-01-18', start: '10:00', end: '11:30', kind: 'exam', label: 'English', subject_id: 'e', room: '', exam_id: null }, { id: '2', date: '2027-01-18', start: '08:00', end: '09:30', kind: 'exam', label: 'Maths', subject_id: 'm', room: '', exam_id: null }] });
    expect(seasonOn([s], '2027-01-20')).toBe(s);
    expect(seasonOn([s], '2027-01-27')).toBeNull();
    expect(seasonDay(s, '2027-01-18').map((i) => i.label)).toEqual(['Maths', 'English']);
  });
});

describe('saving a season (database)', () => {
  let db: AppDatabase;
  let yearId: string;
  beforeEach(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myp-season-'));
    fs.copyFileSync(path.join(__dirname, 'fixtures/v1.0.0-populated.sqlite'), path.join(dir, 'db.sqlite'));
    db = await AppDatabase.open(path.join(dir, 'db.sqlite'));
    yearId = (db.list('academic_years') as any[])[0].id;
  });
  const subj = (name: string) => (db.list('subjects') as any[]).find((s) => s.name.startsWith(name))!.id;
  const input = (o: any = {}) => ({ academic_year_id: yearId, name: 'January exams', start_date: '2027-01-18', end_date: '2027-01-26', parent_id: null, display_mode: 'replace' as const, rotation: 'pause' as const, resource_id: null, items: [
    { date: '2027-01-18', start: '08:00', end: '09:30', kind: 'exam' as const, label: 'Mathematics Paper 1', subject_id: subj('Math'), room: 'Gym' },
    { date: '2027-01-18', start: '09:30', end: '10:00', kind: 'break' as const, label: 'Break', subject_id: null, room: '' },
    { date: '2027-01-19', start: '08:00', end: '09:30', kind: 'exam' as const, label: 'Physics', subject_id: subj('Physics'), room: 'Lab' },
  ], ...o });

  it('creates the season, its schedule and one exam per exam item; breaks are not exams', () => {
    const r = saveExamSeason(db as any, input());
    expect(r.created).toBe(2);
    const exams = (db.list('exams') as any[]).filter((e) => e.season_id === r.season.id);
    expect(exams.map((e) => [e.date, e.time, e.end_time, e.duration_minutes]).sort()).toEqual([['2027-01-18', '08:00', '09:30', 90], ['2027-01-19', '08:00', '09:30', 90]]);
    expect(r.season.schedule_items).toHaveLength(3);
    expect(r.season.schedule_items.filter((i: any) => i.exam_id)).toHaveLength(2);
  });

  it('re-saving (edit dates / replace document) updates instead of duplicating; a personal exam on the same day is linked, not copied', () => {
    const personal = db.create('exams', { title: 'Maths exam', subject_id: subj('Math'), date: '2027-01-18', time: null, academic_year_id: yearId, notes: 'my notes' }) as any;
    const r1 = saveExamSeason(db as any, input());
    expect(r1.linked).toBe(1);
    expect((db.get('exams', personal.id) as any).notes).toBe('my notes');
    const n = db.list('exams').length;
    const r2 = saveExamSeason(db as any, input({ id: r1.season.id, end_date: '2027-01-27' }));
    expect(db.list('exams').length).toBe(n);
    expect(r2.created).toBe(0);
    expect((db.get('academic_periods', r1.season.id) as any).end_date).toBe('2027-01-27');
  });

  it('refuses inconsistent input and changes nothing', () => {
    const before = db.list('academic_periods').length;
    expect(() => saveExamSeason(db as any, input({ end_date: '2027-01-10' }))).toThrow(SeasonError);
    expect(() => saveExamSeason(db as any, input({ items: [{ date: '2027-02-01', start: null, end: null, kind: 'exam', label: 'X', subject_id: null, room: '' }] }))).toThrow(/outside the season/);
    expect(() => saveExamSeason(db as any, input({ items: [{ date: '2027-01-18', start: '10:00', end: '09:00', kind: 'exam', label: 'X', subject_id: null, room: '' }] }))).toThrow(/ends before/);
    expect(db.list('academic_periods').length).toBe(before);
  });

  it('cancelling keeps the exams by default, and lessons return', () => {
    const r = saveExamSeason(db as any, input());
    cancelExamSeason(db as any, r.season.id);
    expect((db.get('academic_periods', r.season.id) as any).status).toBe('cancelled');
    expect((db.list('exams') as any[]).filter((e) => e.season_id === r.season.id)).toHaveLength(2);
    expect(seasonEvents(db.list('academic_periods') as any[])).toEqual([]);
  });

  it('multiple seasons coexist', () => {
    saveExamSeason(db as any, input());
    saveExamSeason(db as any, input({ name: 'June exams', start_date: '2027-06-07', end_date: '2027-06-11', items: [] }));
    expect(seasonEvents(db.list('academic_periods') as any[]).map((e) => e.title).sort()).toEqual(['January exams', 'June exams']);
  });
});
