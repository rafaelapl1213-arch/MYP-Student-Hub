import { describe, it, expect } from 'vitest';
import { parseGradeText, parseExamText, findDate } from '../shared/import/scan';

const subjects = [
  { id: 'maths', name: 'Mathematics' }, { id: 'phy', name: 'Physics' }, { id: 'eng', name: 'English' }, { id: 'spa', name: 'Spanish' }, { id: 'chem', name: 'Chemistry' },
];
const today = '2026-12-07';

describe('dates', () => {
  it('reads common formats', () => {
    expect(findDate('Due 12 Nov 2026', today)?.date).toBe('2026-11-12');
    expect(findDate('Nov 12, 2026', today)?.date).toBe('2026-11-12');
    expect(findDate('12 de noviembre de 2026', today)?.date).toBe('2026-11-12');
    expect(findDate('2026-11-12', today)?.date).toBe('2026-11-12');
    expect(findDate('25/11/2026', today)?.date).toBe('2026-11-25');
    expect(findDate('03/11/2026', today, 'mdy')?.date).toBe('2026-03-11');
    expect(findDate('3 Dec', today)).toEqual({ date: '2026-12-03', guessedYear: true });
    expect(findDate('15 Jan', today, 'dmy', 'future')).toEqual({ date: '2027-01-15', guessedYear: true });
    expect(findDate('31/02/2026', today)?.date).toBeNull();
  });
});

describe('grade screenshots', () => {
  it('reads one assessment with criteria, classification, date and feedback', () => {
    const t = `Mathematics
Unit 3: Linear functions test
Summative · 12 Nov 2026
Criterion A: Knowing and understanding 6/8
Criterion C: Communicating 5 / 8
Teacher comment: Good use of notation.
Check your graph scales.`;
    const [g, ...rest] = parseGradeText(t, subjects, today);
    expect(rest).toEqual([]);
    expect(g.subject_id).toBe('maths');
    expect(g.title).toBe('Unit 3: Linear functions test');
    expect(g.date).toBe('2026-11-12');
    expect(g.classification).toBe('summative');
    expect(g.levels).toEqual({ A: 6, B: null, C: 5, D: null }); // missing criteria stay missing, not zero
    expect(g.feedback).toBe('Good use of notation. Check your graph scales.');
  });
  it('reads several assessments in one image and asks when classification is not stated', () => {
    const t = `Physics - Lab report: pendulum
3 Dec
A 5/8  B 6/8  C 7/8  D n/a
English - Persuasive essay
Formative 2026-11-20
Criterion B 4/8
Criterion D 6/8`;
    const gs = parseGradeText(t, subjects, today);
    expect(gs.length).toBe(2);
    expect(gs[0].subject_id).toBe('phy');
    expect(gs[0].title).toBe('Lab report: pendulum');
    expect(gs[0].levels).toEqual({ A: 5, B: 6, C: 7, D: null });
    expect(gs[0].classification).toBeNull();
    expect(gs[0].issues.join()).toMatch(/Summative or formative/);
    expect(gs[0].issues.join()).toMatch(/Year not shown/);
    expect(gs[1].subject_id).toBe('eng');
    expect(gs[1].classification).toBe('formative');
    expect(gs[1].date).toBe('2026-11-20');
    expect(gs[1].levels).toEqual({ A: null, B: 4, C: null, D: 6 });
  });
  it('keeps a different maximum and rejects impossible levels', () => {
    const g = parseGradeText('Chemistry\nQuiz 2\nCriterion A: 3/4\nCriterion B: 9/8', subjects, today)[0];
    expect(g.levels.A).toBe(3);
    expect(g.max_levels.A).toBe(4);
    expect(g.levels.B).toBeNull();
    expect(g.issues.join()).toMatch(/9\/8 is not a valid level/);
  });
  it('Spanish labels', () => {
    const g = parseGradeText('Spanish\nPrueba oral\nSumativa 5 de noviembre de 2026\nCriterio A: 7 de 8\nCriterio B: 6 de 8', subjects, today)[0];
    expect(g.classification).toBe('summative');
    expect(g.date).toBe('2026-11-05');
    expect(g.levels).toMatchObject({ A: 7, B: 6 });
  });
  it('text without criterion levels gives nothing (no invented grades)', () => {
    expect(parseGradeText('Mathematics\nHomework 4\nSubmitted on time', subjects, today)).toEqual([]);
  });
});

describe('exam timetables', () => {
  it('one exam per line with times, rooms and durations', () => {
    const t = `Mock examinations December 2026
Mon 14 Dec 2026 08:00-09:30 Mathematics Paper 1 Room 12
15/12/2026 10:15 Physics 1h 30min Room Lab 2
Instructions: bring a calculator
Wed 16 Dec 2026 English 08:00 - 10:00`;
    const ex = parseExamText(t, subjects, today);
    expect(ex.length).toBe(3);
    expect(ex[0]).toMatchObject({ subject_id: 'maths', date: '2026-12-14', start: '08:00', end: '09:30', duration_minutes: 90, room: '12' });
    expect(ex[0].title).toMatch(/Mathematics Paper 1/);
    expect(ex[1]).toMatchObject({ subject_id: 'phy', date: '2026-12-15', start: '10:15', end: '11:45', duration_minutes: 90, room: 'Lab 2', instructions: 'bring a calculator' });
    expect(ex[2]).toMatchObject({ subject_id: 'eng', date: '2026-12-16', start: '08:00', end: '10:00' });
  });
  it('date headings apply to the following lines', () => {
    const ex = parseExamText('Thursday 17 December\n08:00 Chemistry 90 min\n11:00 Spanish 60 min', subjects, today);
    expect(ex.map((e) => [e.subject_id, e.date, e.start, e.end])).toEqual([['chem', '2026-12-17', '08:00', '09:30'], ['spa', '2026-12-17', '11:00', '12:00']]);
  });
});

import { matchExisting } from '../shared/import/scan';
describe('grade import duplicates', () => {
  const existing = [{ id: 'a1', subject_id: 'maths', title: 'Unit 3: Linear functions test', date: '2026-11-12', levels: { A: 6, B: null, C: 5, D: null }, classification: 'summative', source: 'assessment' }];
  const g = { subject_id: 'maths', title: 'Unit 3: Linear functions test', date: '2026-11-12', levels: { A: 6, B: null, C: 5, D: null }, max_levels: { A: 8, B: 8, C: 8, D: 8 }, classification: 'summative' as const };
  it('identical record is recognised', () => expect(matchExisting(g, existing)).toEqual({ id: 'a1', same: true, diff: [] }));
  it('a changed level is shown as a difference', () => expect(matchExisting({ ...g, levels: { ...g.levels, C: 6 } }, existing)?.diff).toEqual(['C: 5 → 6']));
  it('another subject is not a duplicate', () => expect(matchExisting({ ...g, subject_id: 'phy' }, existing)).toBeNull());
  it('estimates and hypothetical records are ignored', () => expect(matchExisting(g, [{ ...existing[0], source: 'estimate' }])).toBeNull());
});
