import { describe, it, expect } from 'vitest';
import { parseNaturalDate as p, quickDates } from '../shared/nlpdate';
import { suggestPeriod, periodScope, defaultPeriodTemplate } from '../shared/periods';
import { academicPeriodSchema } from '../shared/schema';

const T = '2026-12-03'; // Thursday
describe('natural-language dates', () => {
  it('relative words, English and Spanish', () => {
    expect(p('today', T).date).toBe(T);
    expect(p('Tomorrow at 8 AM', T)).toEqual({ date: '2026-12-04', time: '08:00' });
    expect(p('mañana a las 15:30', T)).toEqual({ date: '2026-12-04', time: '15:30' });
    expect(p('in three days', T).date).toBe('2026-12-06');
    expect(p('in 2 weeks', T).date).toBe('2026-12-17');
    expect(p('next week', T).date).toBe('2026-12-10');
  });
  it('weekdays', () => {
    expect(p('Friday', T).date).toBe('2026-12-04');
    expect(p('this friday', T).date).toBe('2026-12-04');
    expect(p('thursday', T).date).toBe(T);
    expect(p('next thursday', T).date).toBe('2026-12-10');
    expect(p('Next Tuesday', T).date).toBe('2026-12-08');
    expect(p('viernes', T).date).toBe('2026-12-04');
    expect(p('monday next week', T).date).toBe('2026-12-07');
    expect(p('friday next week', T).date).toBe('2026-12-11');
  });
  it('month names, year rollover and explicit years', () => {
    expect(p('December 10', T).date).toBe('2026-12-10');
    expect(p('10 de diciembre', T).date).toBe('2026-12-10');
    expect(p('Dec 1', T).date).toBe('2027-12-01');
    expect(p('February 29', T).date).toBe('2028-02-29');
    expect(p('february 30', T).error).toBeTruthy();
    expect(p('2027-03-04', T).date).toBe('2027-03-04');
    expect(p('March 4 2027 at 9:15 pm', T)).toEqual({ date: '2027-03-04', time: '21:15' });
  });
  it('numeric dates are ambiguous without a preference', () => {
    const r = p('12/10', T);
    expect(r.date).toBeNull();
    expect(r.ambiguous?.options).toEqual(['2027-10-12', '2026-12-10']);
    expect(p('12/10', T, 'dmy').date).toBe('2027-10-12');
    expect(p('12/10', T, 'mdy').date).toBe('2026-12-10');
    expect(p('25/12', T).date).toBe('2026-12-25'); // only one valid reading
    expect(p('5/5', T).date).toBe('2027-05-05'); // both readings identical
  });
  it('times and errors', () => {
    expect(p('friday at noon', T)).toEqual({ date: '2026-12-04', time: '12:00' });
    expect(p('tomorrow 12am', T).time).toBe('00:00');
    expect(p('tomorrow at 25:00', T).error).toBeTruthy();
    expect(p('blah', T).error).toBeTruthy();
    expect(p('', T).error).toBeTruthy();
  });
  it('quick options', () => {
    expect(quickDates(T).map((q) => q.date)).toEqual(['2026-12-03', '2026-12-04', '2026-12-04', '2026-12-07', '2026-12-10', '2026-12-17']);
  });
});

describe('academic periods', () => {
  const base = { created_at: '', updated_at: '', academic_year_id: 'y' };
  const P = (o: any) => academicPeriodSchema.parse({ ...base, ...o });
  const periods = [
    P({ id: 's1', name: 'Semester 1', kind: 'semester', start_date: '2026-08-01', end_date: '2027-01-15' }),
    P({ id: 'i1', name: 'Interim 1', kind: 'interim', start_date: '2026-08-01', end_date: '2026-10-31', parent_id: 's1' }),
    P({ id: 'ex', name: 'Exams', kind: 'exam_season', start_date: '2027-06-01', end_date: '2027-06-15' }),
    P({ id: 's2', name: 'Semester 2', kind: 'semester', start_date: '2027-01-16', end_date: '2027-06-30' }),
  ];
  it('suggests the most specific period, exam season first, never forces one', () => {
    expect(suggestPeriod(periods, '2026-09-10')?.id).toBe('i1');
    expect(suggestPeriod(periods, '2026-12-10')?.id).toBe('s1');
    expect(suggestPeriod(periods, '2027-06-05')?.id).toBe('ex');
    expect(suggestPeriod(periods, '2025-01-01')).toBeNull();
    expect(suggestPeriod(periods, null)).toBeNull();
  });
  it('a semester scope includes its interims (no double counting needed)', () => {
    expect([...periodScope(periods, 's1')].sort()).toEqual(['i1', 's1']);
    expect([...periodScope(periods, 'i1')]).toEqual(['i1']);
  });
  it('template covers the year with nested interims', () => {
    const t = defaultPeriodTemplate('2026-08-01', '2027-06-30');
    expect(t.map((x) => x.name)).toEqual(['Semester 1', 'Interim 1', 'Semester 2', 'Interim 2', 'End-of-year examinations']);
    expect(t[1].parent).toBe('s1');
  });
});
