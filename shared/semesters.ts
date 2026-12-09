/**
 * 2.2.0 semesters. A year starts in Semester 1; the student moves to Semester 2 explicitly (never because a date
 * arrived). Records belong to a semester by their explicit academic period, otherwise by date within the semesters
 * the student has started. Interims and exam seasons sit inside a semester (parent_id), so importing an interim report
 * never resets anything: evidence before and after Interim 1 keeps counting for Semester 1.
 */
import type { AcademicPeriod, AcademicYear, Report } from './schema';
import { addDays, uid } from './dates';

type Year = Pick<AcademicYear, 'id' | 'start_date' | 'end_date' | 'status' | 'active_semester_id' | 'grade_level' | 'name'> & { semester_log?: AcademicYear['semester_log'] };
type Period = Pick<AcademicPeriod, 'id' | 'academic_year_id' | 'name' | 'kind' | 'start_date' | 'end_date' | 'parent_id' | 'status' | 'sort_order'>;

export function yearSemesters<P extends Period>(periods: P[], yearId: string): P[] {
  return periods
    .filter((p) => p.academic_year_id === yearId && p.kind === 'semester' && p.status !== 'cancelled')
    .sort((a, b) => a.start_date.localeCompare(b.start_date) || a.sort_order - b.sort_order || a.name.localeCompare(b.name));
}

export function activeSemester<P extends Period>(year: Year, periods: P[]): P | null {
  const sems = yearSemesters(periods, year.id);
  return sems.find((s) => s.id === year.active_semester_id) ?? sems.find((s) => s.status === 'active') ?? sems[0] ?? null;
}

/** Semesters the student has reached. Past (archived) years count every semester as reached. */
export function startedSemesters<P extends Period>(year: Year, periods: P[]): P[] {
  const sems = yearSemesters(periods, year.id);
  if (year.status === 'archived') return sems;
  const act = activeSemester(year, periods);
  const i = act ? sems.indexOf(act) : -1;
  return sems.filter((s, j) => j <= i || s.status === 'active' || s.status === 'completed');
}

/** Date ranges used for records without an explicit period: each started semester runs until the next one starts. */
export function effectiveRanges<P extends Period>(year: Year, periods: P[]): { sem: P; start: string; end: string }[] {
  const sems = startedSemesters(year, periods);
  return sems.map((sem, i) => ({
    sem,
    start: i === 0 && year.start_date < sem.start_date ? year.start_date : sem.start_date,
    end: i < sems.length - 1 ? addDays(sems[i + 1].start_date, -1) : sem.end_date > year.end_date ? sem.end_date : year.end_date,
  }));
}

/** The semester a period belongs to (itself, or the semester it is nested in: interims, exam seasons). */
export function semesterIdOfPeriod(periods: Period[], periodId: string | null | undefined): string | null {
  let p = periods.find((x) => x.id === periodId);
  for (let guard = 0; p && guard < 10; guard++) {
    if (p.kind === 'semester') return p.id;
    p = periods.find((x) => x.id === p!.parent_id);
  }
  return null;
}

export function semesterFor(rec: { period_id?: string | null; date?: string | null }, year: Year, periods: Period[]): string | null {
  if (rec.period_id) {
    const s = semesterIdOfPeriod(periods, rec.period_id);
    if (s) return s;
  }
  if (!rec.date) return null;
  return effectiveRanges(year, periods).find((r) => r.start <= rec.date! && rec.date! <= r.end)?.sem.id ?? null;
}

/** Records of one semester (explicit period first, otherwise by date). Rows from other years are ignored. */
export function inSemester<T extends { period_id?: string | null; academic_year_id?: string | null }>(rows: T[], year: Year, periods: Period[], semId: string, dateOf: (r: T) => string | null | undefined = (r: any) => r.date ?? r.due_date): T[] {
  return rows.filter((r) => r.academic_year_id === year.id && semesterFor({ period_id: r.period_id, date: dateOf(r) }, year, periods) === semId);
}

/**
 * Assessments that count for a semester's current grades. Records outside every semester range (dated before the
 * year starts) belong to the first semester, so nothing that counted in 2.1.0 stops counting, and a later semester
 * always starts blank.
 */
export function semesterAssessments<T extends { period_id?: string | null; academic_year_id?: string | null; date?: string | null }>(rows: T[], year: Year | null, periods: Period[], semId: string | null | undefined): T[] {
  if (!year || !semId) return rows;
  const first = startedSemesters(year, periods)[0]?.id ?? null;
  return rows.filter((r) => {
    if (r.academic_year_id && r.academic_year_id !== year.id) return false;
    const s = semesterFor({ period_id: r.period_id, date: r.date }, year, periods);
    return s === semId || (s === null && semId === first);
  });
}

/** The semester a grade check belongs to. Checks saved before 2.2.0 have no period: they belong to the semester
 * their confirmation (or creation) date falls in, which is Semester 1 for every check made before Semester 2 began. */
export function checkSemesterId(c: { period_id?: string | null; confirmed_on?: string | null; created_at?: string | null }, year: Year, periods: Period[]): string | null {
  if (c.period_id) return semesterIdOfPeriod(periods, c.period_id) ?? c.period_id;
  const d = c.confirmed_on ?? c.created_at?.slice(0, 10) ?? null;
  return semesterFor({ date: d }, year, periods) ?? startedSemesters(year, periods)[0]?.id ?? null;
}

const REPORT_SEMESTER: Partial<Record<Report['report_type'], number>> = { interim1: 0, semester1: 0, interim2: 1, semester2: 1 };

/** The semester a report belongs to: its period, then its type (Interim 1 / Semester 1 → first semester), else null. */
export function reportSemesterId(r: Pick<Report, 'period_id' | 'report_type' | 'academic_year_id'>, periods: Period[]): string | null {
  const byPeriod = semesterIdOfPeriod(periods, r.period_id);
  if (byPeriod) return byPeriod;
  const i = REPORT_SEMESTER[r.report_type];
  if (i === undefined || !r.academic_year_id) return null;
  return yearSemesters(periods, r.academic_year_id)[i]?.id ?? null;
}

/** Semesters to show for a year: started ones plus any that already has a report. Never an empty future semester. */
export function visibleSemesters<P extends Period>(year: Year, periods: P[], reports: Pick<Report, 'period_id' | 'report_type' | 'academic_year_id'>[]): P[] {
  const started = new Set(startedSemesters(year, periods).map((s) => s.id));
  const withReports = new Set(reports.filter((r) => r.academic_year_id === year.id).map((r) => reportSemesterId(r, periods)));
  return yearSemesters(periods, year.id).filter((s) => started.has(s.id) || withReports.has(s.id));
}

/** Suggested academic period for a date: the most specific period inside the semester the date falls in. */
export function suggestAcademicPeriod<P extends Period>(year: Year, periods: P[], date: string | null | undefined): P | null {
  if (!date) return null;
  const semId = semesterFor({ date }, year, periods);
  if (!semId) return null;
  const inner = periods.filter((p) => p.academic_year_id === year.id && p.kind !== 'semester' && p.status !== 'cancelled' && p.start_date <= date && date <= p.end_date && semesterIdOfPeriod(periods, p.id) === semId);
  const len = (p: P) => Date.parse(p.end_date) - Date.parse(p.start_date);
  return inner.sort((a, b) => len(a) - len(b))[0] ?? periods.find((p) => p.id === semId) ?? null;
}

export function semesterTitle(sem: { name: string } | null, year: { grade_level: string; name: string } | null) {
  if (!sem) return year?.grade_level || year?.name || '';
  return year?.grade_level ? `${sem.name} — ${year.grade_level}` : sem.name;
}

/* ---------------- Start Semester 2 ---------------- */

export interface ReviewRecord { table: 'assessments' | 'assignments'; id: string; title: string; date: string; period_id: string | null; /** Default choice: move to the new semester. */ move: boolean }

/**
 * Records of the current semester dated on/after the new semester's start date, for the student to review before
 * the switch. Unassigned records default to moving; records explicitly assigned to the current semester (or one of
 * its interims) default to staying. Records already assigned to the next semester are not listed (kept as they are).
 */
export function transitionReview(year: Year, periods: Period[], startDate: string, data: { assessments: any[]; assignments: any[] }): ReviewRecord[] {
  const cur = activeSemester(year, periods);
  if (!cur) return [];
  const out: ReviewRecord[] = [];
  const consider = (table: ReviewRecord['table'], rows: any[], dateOf: (r: any) => string | null, titleOf: (r: any) => string) => {
    for (const r of rows) {
      const d = dateOf(r);
      if (r.academic_year_id !== year.id || !d || d < startDate || r.archived) continue;
      const explicit = semesterIdOfPeriod(periods, r.period_id);
      if (explicit && explicit !== cur.id) continue;
      if (!explicit && semesterFor({ date: d }, year, periods) !== cur.id) continue;
      out.push({ table, id: r.id, title: titleOf(r), date: d, period_id: r.period_id ?? null, move: !explicit });
    }
  };
  consider('assessments', data.assessments.filter((a) => a.source === 'assessment' || a.source === 'teacher_confirmed'), (a) => a.date, (a) => a.title);
  consider('assignments', data.assignments.filter((a) => a.item_type === 'assessment' || a.item_type === 'assignment'), (a) => a.due_date, (a) => a.title);
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Minimal database surface (AppDatabase in the app; a fake in tests). */
export interface SemesterDb {
  get(t: string, id: string): any;
  list(t: string, q?: any): any[];
  create(t: string, row: any): any;
  update(t: string, id: string, patch: any): any;
  remove(t: string, id: string): any;
  transaction<T>(fn: () => T, tables?: string[]): T;
}

export class SemesterError extends Error {
  constructor(message: string, public code: 'NO_YEAR' | 'DUPLICATE' | 'NO_SEMESTER' | 'BAD_DATE' | 'NOTHING_TO_UNDO') {
    super(message);
  }
}

/**
 * Start the next semester in one transaction: completes the current semester (its end date becomes the day before),
 * activates (or creates) the next one from `startDate`, and moves exactly the records the student ticked. Every
 * previous value is logged so undoSemesterStart can restore it. Nothing is deleted.
 */
export function startNextSemester(db: SemesterDb, yearId: string, input: { startDate: string; name?: string; move: { table: ReviewRecord['table']; id: string }[]; keep?: { table: ReviewRecord['table']; id: string }[] }) {
  return db.transaction(() => {
    const year = db.get('academic_years', yearId) as AcademicYear | null;
    if (!year) throw new SemesterError('Academic year not found.', 'NO_YEAR');
    const periods = db.list('academic_periods', { where: { academic_year_id: yearId } }) as AcademicPeriod[];
    let cur = activeSemester(year, periods);
    const sems = yearSemesters(periods, yearId);
    if (input.startDate <= (cur?.start_date ?? year.start_date) || input.startDate > year.end_date) throw new SemesterError('Choose a start date after the current semester began and before the end of the academic year.', 'BAD_DATE');
    const log = [...(year.semester_log ?? [])];
    // Semester 1 may not exist yet (older data): create it covering the year so far.
    if (!cur) cur = db.create('academic_periods', { academic_year_id: yearId, name: 'Semester 1', kind: 'semester', start_date: year.start_date, end_date: year.end_date, status: 'active', sort_order: 0 }) as AcademicPeriod;
    const idx = sems.findIndex((s) => s.id === cur!.id);
    let next = idx >= 0 ? sems[idx + 1] ?? null : null;
    if (next && (next.status === 'active' || next.status === 'completed')) throw new SemesterError(`${next.name} has already been started.`, 'DUPLICATE');
    // Schools here have two semesters: once the second one is active there is nothing further to start (a second
    // press of Start Semester 2 must not create a "Semester 3"). The next step is a new academic year.
    if (!next && idx >= 1) throw new SemesterError(`${cur.name} has already been started. The next step is finishing this academic year.`, 'DUPLICATE');
    const n = (idx >= 0 ? idx : 0) + 2;
    const entry = { id: uid(), semester_id: '', previous_id: cur.id, started_on: input.startDate, at: new Date().toISOString(), created: false, previous_end: cur.end_date, previous_start: next?.start_date ?? null, previous_status: next?.status ?? null, reassigned: [] as { table: string; id: string; from: string | null }[], undone_at: null };
    db.update('academic_periods', cur.id, { status: 'completed', ...(cur.end_date >= input.startDate ? { end_date: addDays(input.startDate, -1) } : {}) });
    if (next) {
      db.update('academic_periods', next.id, { status: 'active', start_date: input.startDate, ...(next.end_date < input.startDate ? { end_date: year.end_date } : {}) });
      // Interims of the next semester that began before the new start date keep their own dates.
    } else {
      next = db.create('academic_periods', { academic_year_id: yearId, name: input.name?.trim() || `Semester ${n}`, kind: 'semester', start_date: input.startDate, end_date: year.end_date, status: 'active', sort_order: n - 1 }) as AcademicPeriod;
      entry.created = true;
    }
    entry.semester_id = next.id;
    for (const m of input.move) {
      const row = db.get(m.table, m.id);
      if (!row) continue;
      entry.reassigned.push({ table: m.table, id: m.id, from: row.period_id ?? null });
      db.update(m.table, m.id, { period_id: next.id });
    }
    // Records the student chose to keep in the previous semester are pinned to it explicitly.
    for (const k of input.keep ?? []) {
      const row = db.get(k.table, k.id);
      if (!row || row.period_id) continue;
      entry.reassigned.push({ table: k.table, id: k.id, from: null });
      db.update(k.table, k.id, { period_id: cur.id });
    }
    log.push(entry as any);
    db.update('academic_years', yearId, { active_semester_id: next.id, semester_log: log });
    return { semester: db.get('academic_periods', next.id) as AcademicPeriod, previous: db.get('academic_periods', cur.id) as AcademicPeriod, moved: input.move.length };
  }, ['academic_years', 'academic_periods', 'assessments', 'assignments']);
}

/** Undo the latest semester start exactly (restores dates, statuses and every reassigned record). */
export function undoSemesterStart(db: SemesterDb, yearId: string) {
  return db.transaction(() => {
    const year = db.get('academic_years', yearId) as AcademicYear | null;
    if (!year) throw new SemesterError('Academic year not found.', 'NO_YEAR');
    const log = [...(year.semester_log ?? [])];
    const i = log.map((e) => !e.undone_at).lastIndexOf(true);
    if (i < 0) throw new SemesterError('There is no semester start to undo.', 'NOTHING_TO_UNDO');
    const e = log[i];
    for (const r of e.reassigned) if (db.get(r.table, r.id)) db.update(r.table, r.id, { period_id: r.from });
    const prev = e.previous_id ? db.get('academic_periods', e.previous_id) : null;
    if (prev) db.update('academic_periods', prev.id, { status: 'active', ...(e.previous_end ? { end_date: e.previous_end } : {}) });
    let kept = 0;
    if (e.created) {
      kept = ['assessments', 'assignments', 'reports', 'grade_checks'].reduce((n, t) => n + db.list(t, { where: { period_id: e.semester_id } }).length, 0);
      if (kept) db.update('academic_periods', e.semester_id, { status: 'planned' });
      else db.remove('academic_periods', e.semester_id);
    } else if (db.get('academic_periods', e.semester_id)) {
      db.update('academic_periods', e.semester_id, { status: e.previous_status ?? null, ...(e.previous_start ? { start_date: e.previous_start } : {}) });
    }
    log[i] = { ...e, undone_at: new Date().toISOString() };
    db.update('academic_years', yearId, { active_semester_id: e.previous_id, semester_log: log });
    return { restored: e.reassigned.length, keptRecords: kept };
  }, ['academic_years', 'academic_periods', 'assessments', 'assignments']);
}
