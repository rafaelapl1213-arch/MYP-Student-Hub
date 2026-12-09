import type { AcademicPeriod, AcademicYear } from './schema';

/** Periods that contain a date. Interims nested in semesters both match (reporting windows overlap). */
export function periodsContaining(periods: AcademicPeriod[], date: string): AcademicPeriod[] {
  return periods.filter((p) => p.start_date <= date && date <= p.end_date);
}

/**
 * Suggest the period for an assessment date: the most specific (shortest) matching period, preferring an exam season.
 * This is only a suggestion — it is shown to the student, never saved silently.
 */
export function suggestPeriod(periods: AcademicPeriod[], date: string | null | undefined): AcademicPeriod | null {
  if (!date) return null;
  const m = periodsContaining(periods, date);
  if (!m.length) return null;
  const exam = m.find((p) => p.kind === 'exam_season');
  if (exam) return exam;
  const len = (p: AcademicPeriod) => Date.parse(p.end_date) - Date.parse(p.start_date);
  return [...m].sort((a, b) => len(a) - len(b))[0];
}

/** All period ids that "belong" to a period for reporting: the period itself plus periods nested in it. */
export function periodScope(periods: AcademicPeriod[], periodId: string): Set<string> {
  const out = new Set([periodId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of periods) if (p.parent_id && out.has(p.parent_id) && !out.has(p.id)) (out.add(p.id), (grew = true));
  }
  return out;
}

export function currentPeriods(periods: AcademicPeriod[], today: string) {
  return periodsContaining(periods, today).sort((a, b) => (Date.parse(a.end_date) - Date.parse(a.start_date)) - (Date.parse(b.end_date) - Date.parse(b.start_date)));
}

export function yearForDate(years: AcademicYear[], date: string): AcademicYear | null {
  return years.find((y) => y.start_date <= date && date <= y.end_date) ?? null;
}

/** Template for a typical school year — the student edits every date before saving. */
export function defaultPeriodTemplate(start: string, end: string) {
  const s = new Date(start + 'T00:00:00Z').getTime();
  const e = new Date(end + 'T00:00:00Z').getTime();
  const at = (f: number) => new Date(s + (e - s) * f).toISOString().slice(0, 10);
  const day = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const mid = at(0.5);
  return [
    { key: 's1', name: 'Semester 1', kind: 'semester' as const, start_date: start, end_date: mid, parent: null },
    { key: 'i1', name: 'Interim 1', kind: 'interim' as const, start_date: start, end_date: at(0.25), parent: 's1' },
    { key: 's2', name: 'Semester 2', kind: 'semester' as const, start_date: day(mid, 1), end_date: end, parent: null },
    { key: 'i2', name: 'Interim 2', kind: 'interim' as const, start_date: day(mid, 1), end_date: at(0.75), parent: 's2' },
    { key: 'ex', name: 'End-of-year examinations', kind: 'exam_season' as const, start_date: day(end, -21), end_date: day(end, -7), parent: null },
  ];
}
