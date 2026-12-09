import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { api } from './api';
import type { Row, Settings, TableName, Subject, AcademicYear } from '../../shared/schema';
import { defaultSettings, YEAR_SCOPED } from '../../shared/schema';
import { countedAssessments } from '../../shared/grading';
import { activeSemester, semesterAssessments } from '../../shared/semesters';
import { seasonEvents } from '../../shared/examseason';
import { systemTimeZone, toWall, isValidTimeZone } from '../../shared/dates';

/**
 * Tiny reactive cache over the main-process database. Every view reads from it, and the main process broadcasts
 * `db:changed` after each write, so all views (dashboard, calendar, kanban…) stay synchronised.
 */
type Entry = { rows: any[] | null; loading: Promise<void> | null; version: number };
const cache = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();

function entry(t: string): Entry {
  let e = cache.get(t);
  if (!e) cache.set(t, (e = { rows: null, loading: null, version: 0 }));
  return e;
}
function emit(t: string) {
  listeners.get(t)?.forEach((l) => l());
}
async function load(t: string) {
  const e = entry(t);
  const p = (async () => {
    const rows = t === 'settings' ? [await api.settings.get()] : await api.db.list(t);
    e.rows = rows;
    e.version++;
    emit(t);
  })();
  e.loading = p;
  try {
    await p;
  } finally {
    e.loading = null;
  }
}
export function invalidate(tables: string[]) {
  for (const t of tables) if (cache.has(t)) load(t).catch(console.error);
}
let listening = false;
function ensureListening() {
  if (listening || typeof window === 'undefined' || !window.api) return;
  listening = true;
  window.api.on('db:changed', (tables: string[]) => invalidate(tables));
}

function subscribe(t: string, fn: () => void) {
  ensureListening();
  let set = listeners.get(t);
  if (!set) listeners.set(t, (set = new Set()));
  set.add(fn);
  const e = entry(t);
  if (e.rows === null && !e.loading) load(t).catch(console.error);
  return () => set!.delete(fn);
}

const EMPTY: any[] = [];
/** Every row of a table, across all academic years (history, libraries, lookups). */
export function useAllTable<T extends TableName>(t: T): Row<T>[] {
  const rows = useSyncExternalStore(
    (fn) => subscribe(t, fn),
    () => entry(t).rows ?? EMPTY,
  );
  return rows as Row<T>[];
}

/* ---- which academic year is on screen (defaults to the active one) ---- */
let viewYear: string | null = null; // null = follow the active year
const viewListeners = new Set<() => void>();
export function setViewYear(id: string | null) {
  viewYear = id;
  viewListeners.forEach((l) => l());
}
function useViewYearRaw() {
  return useSyncExternalStore(
    (fn) => (viewListeners.add(fn), () => viewListeners.delete(fn)),
    () => viewYear,
  );
}
export function useYear() {
  const s = useSettings();
  const years = useAllTable('academic_years');
  const raw = useViewYearRaw();
  const viewId = raw ?? s.active_year_id ?? null;
  const year = years.find((y) => y.id === viewId) ?? null;
  const active = years.find((y) => y.id === s.active_year_id) ?? null;
  const isPast = !!raw && raw !== s.active_year_id;
  return { viewId, year, active, years: years as AcademicYear[], isPast, readOnly: !!year && year.status === 'archived' && !year.unlocked, setView: setViewYear };
}

/** Week A / Week B rotation of the academic year on screen (null = one timetable every week). */
export function useSchedule() {
  return useYear().year?.schedule ?? null;
}

/** Rows of the academic year on screen. Year-scoped tables never mix years in everyday views. */
export function useTable<T extends TableName>(t: T): Row<T>[] {
  const rows = useAllTable(t);
  const { viewId } = useYear();
  return useMemo(() => {
    if (!(YEAR_SCOPED as string[]).includes(t)) return rows;
    return (rows as any[]).filter((r) => (viewId ? r.academic_year_id === viewId : !r.academic_year_id)) as Row<T>[];
  }, [rows, viewId, t]);
}
export function useLoaded(...tables: string[]) {
  const [, force] = useState(0);
  useEffect(() => {
    const unsubs = tables.map((t) => subscribe(t, () => force((x) => x + 1)));
    return () => unsubs.forEach((u) => u());
  }, [tables.join(',')]);
  return tables.every((t) => entry(t).rows !== null);
}

export function useSettings(): Settings {
  const rows = useSyncExternalStore(
    (fn) => subscribe('settings', fn),
    () => entry('settings').rows ?? EMPTY,
  );
  return (rows[0] as Settings) ?? DEFAULTS;
}
const DEFAULTS = defaultSettings();
export async function saveSettings(patch: unknown) {
  const s = await api.settings.set(patch);
  entry('settings').rows = [s];
  emit('settings');
  return s;
}

export function useTimeZone() {
  const s = useSettings();
  return s.timezone && isValidTimeZone(s.timezone) ? s.timezone : systemTimeZone();
}

/** Current wall-clock time in the student's time zone, refreshed every 30 s. */
export function useNow(intervalMs = 30000) {
  const tz = useTimeZone();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), intervalMs);
    const vis = () => setNow(Date.now());
    document.addEventListener('visibilitychange', vis);
    return () => {
      clearInterval(iv);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [intervalMs]);
  const wall = toWall(now, tz);
  return { now, wall, today: wall.slice(0, 10), tz };
}

/** Subjects of the year on screen (`active`, `inYear`) plus every subject ever (`get` works for historical records). */
export function useSubjects() {
  const everything = useAllTable('subjects');
  const subjects = useTable('subjects');
  return useMemo(() => {
    const active = subjects.filter((s) => !s.archived).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    const byId = new Map(everything.map((s) => [s.id, s]));
    return { all: subjects, everything, active, byId, get: (id: string | null | undefined): Subject | undefined => (id ? byId.get(id) : undefined) };
  }, [subjects, everything]);
}

/** Assessments that count towards grades: a result superseded by a graded catch-up is left out (see countedAssessments). */
export function useCountedAssessments() {
  const assessments = useTable('assessments');
  const assignments = useTable('assignments');
  return useMemo(() => countedAssessments(assessments, assignments), [assessments, assignments]);
}

/** The semester on screen: the active semester of the year being viewed, with its periods. */
export function useSemester() {
  const { year } = useYear();
  const periods = useTable('academic_periods');
  return useMemo(() => {
    const ps = year ? periods.filter((p) => p.academic_year_id === year.id) : [];
    return { year, periods: ps, semester: year ? activeSemester(year, ps) : null };
  }, [year, periods]);
}

/** Counted assessments of the active semester: Semester 2 starts blank, Semester 1 results stay in its history. */
export function useSemesterAssessments() {
  const all = useCountedAssessments();
  const { year, periods, semester } = useSemester();
  return useMemo(() => semesterAssessments(all, year, periods, semester?.id), [all, year, periods, semester?.id]);
}

/** Calendar events plus examination seasons, for timetable logic (lessons replaced, Week A/B rotation paused). */
export function useDayEvents() {
  const events = useTable('events');
  const periods = useTable('academic_periods');
  return useMemo(() => [...events, ...seasonEvents(periods)] as (typeof events[number] & { pause_rotation?: boolean })[], [events, periods]);
}
