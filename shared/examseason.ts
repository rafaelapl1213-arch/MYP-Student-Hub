/**
 * 2.2.0 examination seasons. A season is an academic period (kind 'exam_season') inside a semester with its own day
 * structure: exams, breaks, lunch, revision, free periods and early dismissal, read from an exam timetable document
 * and reviewed by the student. During the season the timetable shows that schedule instead of lessons (default) or
 * alongside them; the Week A/B timetables are never modified, and the rotation is either interrupted or continues.
 * After the last day the regular Week A/B timetable returns by itself.
 */
import type { AcademicPeriod, Exam, Subject, ExamScheduleItem } from './schema';
import type { SemesterDb } from './semesters';
import { parseExamText, findDate, type ExamDraft } from './import/scan';
import { timeToMinutes, minutesToTime, uid } from './dates';

export type SeasonItemKind = ExamScheduleItem['kind'];
export const SEASON_ITEM_LABEL: Record<SeasonItemKind, string> = { exam: 'Exam', break: 'Break', lunch: 'Lunch', revision: 'Revision', free: 'Free', dismissal: 'Early dismissal', other: 'Other' };

/** Non-exam rows of an exam timetable, recognised by keyword (English and Spanish). Everything else is an exam. */
export function classifyItem(label: string): SeasonItemKind {
  const t = label.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (/\b(lunch|almuerzo|comida)\b/.test(t)) return 'lunch';
  if (/\b(break|recess|recreo|receso|descanso)\b/.test(t)) return 'break';
  if (/\b(revision|review|repaso|study (period|time|hall)|estudio)\b/.test(t)) return 'revision';
  if (/\b(early dismissal|dismissal|salida( temprana)?|home time|students leave)\b/.test(t)) return 'dismissal';
  if (/\b(free( period)?|libre|no exams?|sin examen(es)?)\b/.test(t)) return 'free';
  return 'exam';
}

export interface SeasonDraftItem extends ExamDraft { kind: SeasonItemKind }

/**
 * Read an exam timetable into schedule items. Times are taken only from the document — never invented. A date line
 * saying "no exams" becomes a whole free day (no times).
 */
export function parseSeasonText(text: string, subjects: Pick<Subject, 'id' | 'name'>[], today: string, pref: 'dmy' | 'mdy' | 'ymd' = 'dmy'): SeasonDraftItem[] {
  const out: SeasonDraftItem[] = parseExamText(text, subjects, today, pref).map((d) => {
    const kind = classifyItem(d.subject_label || d.title);
    if (kind === 'exam') return { ...d, kind };
    // A break or lunch is not an exam: no subject, and the "subject not recognised" hint does not apply.
    return { ...d, kind, subject_id: null, title: d.title || SEASON_ITEM_LABEL[kind], issues: d.issues.filter((i) => !i.startsWith('Subject')) };
  });
  // Days without exams ("Thursday 21 January — no exams"), which carry no time and are skipped by the exam parser.
  let k = out.length;
  for (const line of text.split(/\r?\n/)) {
    if (!/no exams?|sin ex[aá]men(es)?|no hay ex[aá]men/i.test(line)) continue;
    const d = findDate(line, today, pref, 'future');
    if (!d?.date || out.some((o) => o.date === d.date && o.kind === 'free' && !o.start)) continue;
    out.push({ key: `free-${++k}`, subject_label: '', subject_id: null, title: 'No exams', date: d.date, start: null, end: null, duration_minutes: null, room: '', instructions: '', issues: [], kind: 'free' });
  }
  return out.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || (a.start ?? '').localeCompare(b.start ?? ''));
}

/** First and last dates of a season's items (null without dated items). */
export function itemRange(items: { date: string | null }[]): { start: string; end: string } | null {
  const ds = items.map((i) => i.date).filter((d): d is string => !!d).sort();
  return ds.length ? { start: ds[0], end: ds[ds.length - 1] } : null;
}

export const isSeason = (p: Pick<AcademicPeriod, 'kind' | 'status'>) => p.kind === 'exam_season' && p.status !== 'cancelled';
/**
 * A season that changes the timetable: one saved through the exam-timetable import/editor (it always has a display
 * mode). Exam-season periods from 2.1.0 and earlier — and the default "End-of-year examinations" label of a new year —
 * were only labels and stay labels: they never hide lessons or pause Week A/B until the student sets them up.
 */
export const isTimetableSeason = (p: Pick<AcademicPeriod, 'kind' | 'status' | 'display_mode'>) => isSeason(p) && p.display_mode != null;

/** Seasons as timetable pseudo events: 'replace' hides lessons (2.1.0 `exam_display: 'instead'`), and a season set to
 * interrupt the rotation pauses Week A/B counting. */
export function seasonEvents(periods: Pick<AcademicPeriod, 'id' | 'name' | 'kind' | 'status' | 'start_date' | 'end_date' | 'display_mode' | 'rotation'>[]) {
  return periods.filter(isTimetableSeason).map((p) => ({
    id: `season:${p.id}`,
    season_id: p.id,
    title: p.name,
    kind: 'exam_session' as const,
    all_day: true,
    start: `${p.start_date}T00:00`,
    end: `${p.end_date}T23:59`,
    exam_display: (p.display_mode ?? 'replace') === 'replace' ? ('instead' as const) : ('alongside' as const),
    pause_rotation: (p.rotation ?? 'pause') === 'pause',
  }));
}

/** The active season covering a date, if any. */
export function seasonOn<P extends Pick<AcademicPeriod, 'kind' | 'status' | 'start_date' | 'end_date' | 'display_mode'>>(periods: P[], date: string): P | null {
  return periods.filter(isTimetableSeason).find((p) => p.start_date <= date && date <= p.end_date) ?? null;
}

/** The season's own schedule for one day, in time order (whole-day items first). */
export function seasonDay(season: Pick<AcademicPeriod, 'schedule_items'>, date: string) {
  return season.schedule_items.filter((i) => i.date === date).sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''));
}

/* ---------------- Saving ---------------- */

export interface SeasonInput {
  id?: string | null;
  academic_year_id: string;
  name: string;
  start_date: string;
  end_date: string;
  /** The semester the season belongs to. */
  parent_id: string | null;
  display_mode: 'replace' | 'alongside';
  rotation: 'pause' | 'continue';
  resource_id: string | null;
  items: { date: string; start: string | null; end: string | null; kind: SeasonItemKind; label: string; subject_id: string | null; room: string; instructions?: string; duration_minutes?: number | null; exam_id?: string | null; link_assignment?: string | null }[];
}

export class SeasonError extends Error {}

const sameExam = (a: Pick<Exam, 'date' | 'subject_id' | 'title'>, b: { date: string; subject_id: string | null; label: string }) =>
  a.date === b.date && ((!!b.subject_id && a.subject_id === b.subject_id) || a.title.trim().toLowerCase() === b.label.trim().toLowerCase());

/**
 * Create or update a season in one transaction. Exam items become exams (linked to the season); an existing exam on
 * the same day for the same subject is updated and linked instead of duplicated, and personal exams outside the season
 * are never touched. Non-exam items (breaks, lunch, revision…) only live in the season's schedule.
 */
export function saveExamSeason(db: SemesterDb, input: SeasonInput) {
  if (!input.name.trim()) throw new SeasonError('Give the examination season a name.');
  if (!input.start_date || !input.end_date || input.end_date < input.start_date) throw new SeasonError('The season needs a start date on or before its end date.');
  const outside = input.items.find((i) => i.date < input.start_date || i.date > input.end_date);
  if (outside) throw new SeasonError(`“${outside.label || SEASON_ITEM_LABEL[outside.kind]}” on ${outside.date} is outside the season dates.`);
  const bad = input.items.find((i) => i.start && i.end && timeToMinutes(i.end) <= timeToMinutes(i.start));
  if (bad) throw new SeasonError(`“${bad.label || SEASON_ITEM_LABEL[bad.kind]}” on ${bad.date} ends before it starts.`);
  return db.transaction(() => {
    const prev = input.id ? (db.get('academic_periods', input.id) as AcademicPeriod | null) : null;
    const base = { academic_year_id: input.academic_year_id, name: input.name.trim(), kind: 'exam_season', start_date: input.start_date, end_date: input.end_date, parent_id: input.parent_id, display_mode: input.display_mode, rotation: input.rotation, resource_id: input.resource_id ?? prev?.resource_id ?? null, status: 'planned' };
    const season = (prev ? db.update('academic_periods', prev.id, base) : db.create('academic_periods', { ...base, schedule_items: [] })) as AcademicPeriod;
    const existing = db.list('exams', { where: { academic_year_id: input.academic_year_id } }) as Exam[];
    const kept = new Set<string>();
    let created = 0, linked = 0;
    const items: ExamScheduleItem[] = input.items.map((i) => {
      let exam_id: string | null = null;
      if (i.kind === 'exam') {
        const duration = i.duration_minutes ?? (i.start && i.end ? timeToMinutes(i.end) - timeToMinutes(i.start) : null);
        const row = { title: i.label.trim() || 'Exam', subject_id: i.subject_id, date: i.date, time: i.start, end_time: i.end ?? (i.start && duration ? minutesToTime(timeToMinutes(i.start) + duration) : null), duration_minutes: duration && duration > 0 ? duration : 60, location: i.room, academic_year_id: input.academic_year_id, season_id: season.id, ...(i.instructions ? { instructions: i.instructions } : {}), ...(i.link_assignment ? { assignment_id: i.link_assignment } : {}) };
        const match = (i.exam_id && existing.find((e) => e.id === i.exam_id)) || existing.find((e) => !kept.has(e.id) && (e.season_id === season.id || !e.season_id) && sameExam(e, i));
        if (match) {
          db.update('exams', match.id, { ...row, notes: match.notes, topics: match.topics });
          exam_id = match.id;
          linked++;
        } else {
          exam_id = (db.create('exams', row) as Exam).id;
          created++;
        }
        kept.add(exam_id);
      }
      return { id: uid(), date: i.date, start: i.start, end: i.end, kind: i.kind, label: i.label, subject_id: i.kind === 'exam' ? i.subject_id : null, room: i.room, exam_id };
    });
    // Exams this season created earlier that the student removed from the schedule are unlinked, not deleted.
    for (const e of existing) if (e.season_id === season.id && !kept.has(e.id)) db.update('exams', e.id, { season_id: null });
    db.update('academic_periods', season.id, { schedule_items: items });
    return { season: db.get('academic_periods', season.id) as AcademicPeriod, created, linked };
  }, ['academic_periods', 'exams']);
}

/** Cancel a season: lessons come back on its dates. Its exams are kept (they may still happen) unless asked. */
export function cancelExamSeason(db: SemesterDb, id: string, removeExams = false) {
  return db.transaction(() => {
    const s = db.get('academic_periods', id) as AcademicPeriod | null;
    if (!s || s.kind !== 'exam_season') throw new SeasonError('Examination season not found.');
    db.update('academic_periods', id, { status: 'cancelled' });
    let removed = 0;
    for (const e of db.list('exams', { where: { season_id: id } }) as Exam[]) {
      if (removeExams) (db.remove('exams', e.id), removed++);
    }
    return { removed };
  }, ['academic_periods', 'exams']);
}
