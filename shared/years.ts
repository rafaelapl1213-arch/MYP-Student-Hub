import type { AppDatabase } from './db-core';
import { DbError } from './db-core';
import type { AcademicYear, Subject } from './schema';
import { YEAR_SCOPED } from './schema';
import { uid } from './dates';

/**
 * Academic-year lifecycle. Finishing a year archives it (read-only, nothing deleted); starting a year creates a fresh
 * workspace. Historical records keep their year, programme and grading; IB Diploma core work belongs to a cohort that
 * spans DP Year 1 and Year 2, so it carries forward automatically.
 */

export interface YearSummary {
  year: AcademicYear;
  counts: Record<string, number>;
  unresolved: { openAssignments: { id: string; title: string }[]; awaitingGrade: { id: string; title: string }[]; unclassified: number; withoutPeriod: number; unfinishedCore: { id: string; title: string; kind: string }[]; reports: number };
}

export function yearSummary(db: AppDatabase, yearId: string): YearSummary {
  const year = db.get('academic_years', yearId) as AcademicYear | null;
  if (!year) throw new DbError('Academic year not found', 'NOT_FOUND');
  const counts = db.impact('academic_years', yearId);
  const asg = (db.list('assignments', { where: { academic_year_id: yearId } }) as any[]).filter((a) => !a.archived);
  const asm = db.list('assessments', { where: { academic_year_id: yearId } }) as any[];
  const core = (db.list('core_items') as any[]).filter((c) => (year.cohort_id ? c.cohort_id === year.cohort_id : c.academic_year_id === yearId));
  return {
    year,
    counts,
    unresolved: {
      openAssignments: asg.filter((a) => !['done', 'graded', 'cancelled', 'excused'].includes(a.status)).map((a) => ({ id: a.id, title: a.title })),
      awaitingGrade: asg.filter((a) => a.status === 'awaiting_grade' || (a.classification === 'summative' && a.status === 'review')).map((a) => ({ id: a.id, title: a.title })),
      unclassified: asg.filter((a) => a.classification === 'unclassified').length + asm.filter((a) => a.classification === 'unclassified' && a.source === 'assessment').length,
      withoutPeriod: asm.filter((a) => a.source === 'assessment' && !a.period_id).length,
      unfinishedCore: core.filter((c) => c.status !== 'completed').map((c) => ({ id: c.id, title: c.title, kind: c.kind })),
      reports: counts.reports ?? 0,
    },
  };
}

/**
 * Archive a year. `verifiedBackup` must be the path/id of a backup created and verified just before — this function
 * refuses to run without one. Nothing is deleted; the year becomes read-only and leaves the everyday views.
 */
export function finishYear(db: AppDatabase, yearId: string, verifiedBackup: string) {
  if (!verifiedBackup) throw new DbError('Create a verified backup before finishing the year.', 'BACKUP_REQUIRED');
  const s = yearSummary(db, yearId);
  if (s.year.status === 'archived') throw new DbError('This year is already archived.', 'ALREADY_ARCHIVED');
  const before = db.counts();
  db.update('academic_years', yearId, { status: 'archived', unlocked: false, archived_at: new Date().toISOString(), summary: { counts: s.counts, backup: verifiedBackup, unresolved: { open: s.unresolved.openAssignments.length, unclassified: s.unresolved.unclassified } } });
  if (db.getSettings().active_year_id === yearId) db.setSettings({ active_year_id: null });
  const after = db.counts();
  for (const t of Object.keys(before)) if (before[t] !== after[t]) throw new DbError(`Integrity check failed: ${t} changed while archiving`, 'INTEGRITY');
  return s;
}

export function unlockYear(db: AppDatabase, yearId: string, unlocked: boolean) {
  return db.update('academic_years', yearId, { unlocked });
}

export interface NewSubjectInput {
  name: string;
  color?: string;
  teacher?: string;
  classroom?: string;
  level?: 'HL' | 'SL' | null;
  subject_group?: string;
  credits?: number;
  target_grade?: number | null;
  /** Continue the identity of a previous subject (e.g. MYP Chemistry → DP Chemistry HL). */
  continues_subject_id?: string | null;
  criteria_names?: Subject['criteria_names'];
  active_criteria?: Subject['active_criteria'];
}

export interface NewYearInput {
  name: string;
  start_date: string;
  end_date: string;
  grade_level: string;
  programme: AcademicYear['programme'];
  programme_year?: number | null;
  school?: string;
  periods?: { key: string; name: string; kind: 'interim' | 'semester' | 'exam_season' | 'custom'; start_date: string; end_date: string; parent: string | null; report_date?: string | null }[];
  subjects?: NewSubjectInput[];
  /** Copy notes/resources of these previous-year subjects into their continuing subject (never automatic). */
  copy_resources_from?: string[];
  activate?: boolean;
}

/** Create a new academic year workspace. Refuses duplicates and overlapping active years; never touches old records. */
export function startYear(db: AppDatabase, input: NewYearInput) {
  if (input.end_date <= input.start_date) throw new DbError('The year must end after it starts.', 'VALIDATION');
  const years = db.list('academic_years') as AcademicYear[];
  if (years.some((y) => y.name.trim().toLowerCase() === input.name.trim().toLowerCase())) throw new DbError(`An academic year called “${input.name}” already exists.`, 'DUPLICATE');
  const activeOverlap = years.find((y) => y.status === 'active' && y.start_date <= input.end_date && input.start_date <= y.end_date);
  if (activeOverlap) throw new DbError(`“${activeOverlap.name}” is still active and overlaps these dates. Finish it first.`, 'OVERLAP');

  // IB Diploma Year 2 continues the cohort of Year 1 so EE/CAS/TOK/IA progress carries forward.
  const prev = [...years].sort((a, b) => b.end_date.localeCompare(a.end_date))[0];
  const cohort = input.programme === 'ibdp' ? (prev?.programme === 'ibdp' && prev.cohort_id && (input.programme_year ?? 1) > (prev.programme_year ?? 1) ? prev.cohort_id : 'cohort-' + uid()) : null;

  let year!: AcademicYear;
  db.transaction(() => {
    year = db.create('academic_years', { name: input.name.trim(), start_date: input.start_date, end_date: input.end_date, grade_level: input.grade_level, programme: input.programme, programme_year: input.programme_year ?? null, school: input.school ?? '', status: input.activate === false ? 'planned' : 'active', cohort_id: cohort }) as AcademicYear;
    const keyToId = new Map<string, string>();
    for (const p of input.periods ?? []) {
      const row = db.create('academic_periods', { academic_year_id: year.id, name: p.name, kind: p.kind, start_date: p.start_date, end_date: p.end_date, parent_id: p.parent ? keyToId.get(p.parent) ?? null : null, report_date: p.report_date ?? null });
      keyToId.set(p.key, row.id);
    }
    const oldToNew = new Map<string, string>();
    (input.subjects ?? []).forEach((s, i) => {
      const prevSubj = s.continues_subject_id ? (db.get('subjects', s.continues_subject_id) as Subject | null) : null;
      const row = db.create('subjects', {
        academic_year_id: year.id,
        name: s.name,
        color: s.color ?? prevSubj?.color ?? '#6366f1',
        teacher: s.teacher ?? '',
        classroom: s.classroom ?? '',
        level: input.programme === 'ibdp' ? s.level ?? null : null,
        subject_group: s.subject_group ?? '',
        credits: s.credits ?? 1,
        target_grade: s.target_grade ?? null,
        programme: input.programme,
        lineage_id: prevSubj ? prevSubj.lineage_id ?? prevSubj.id : null,
        sort_order: i,
        // IB DP subjects are not assessed with MYP criteria A–D by default; criteria names can be configured.
        ...(s.criteria_names ? { criteria_names: s.criteria_names } : {}),
        ...(s.active_criteria ? { active_criteria: s.active_criteria } : {}),
      });
      if (!prevSubj) db.update('subjects', row.id, { lineage_id: row.id });
      if (prevSubj) oldToNew.set(prevSubj.id, row.id);
    });
    for (const oldId of input.copy_resources_from ?? []) {
      const newId = oldToNew.get(oldId);
      if (!newId) continue;
      for (const n of db.list('notes', { where: { subject_id: oldId } }) as any[]) db.create('notes', { title: n.title, content: n.content, tags: [...n.tags, 'from-previous-year'], subject_id: newId, academic_year_id: year.id });
      for (const r of db.list('resources', { where: { subject_id: oldId } }) as any[]) db.create('resources', { title: r.title, kind: r.kind, url: r.url, stored_name: r.stored_name, original_name: r.original_name, size: r.size, mime: r.mime, notes: r.notes, subject_id: newId, academic_year_id: year.id });
    }
    if (input.activate !== false) db.setSettings({ active_year_id: year.id, nav: { show_ib_core: input.programme === 'ibdp' } });
  }, ['academic_years', 'academic_periods', 'subjects', 'notes', 'resources', 'settings']);
  return year;
}

/** Make an existing (archived or planned) year the one shown in everyday views. */
export function activateYear(db: AppDatabase, yearId: string) {
  const y = db.get('academic_years', yearId) as AcademicYear | null;
  if (!y) throw new DbError('Academic year not found', 'NOT_FOUND');
  if (y.status === 'planned') db.update('academic_years', yearId, { status: 'active' });
  db.setSettings({ active_year_id: yearId });
}

/** Filter helper used by every everyday view: only the current workspace's records. */
export function inYear<T extends { academic_year_id?: string | null }>(rows: T[], yearId: string | null): T[] {
  if (!yearId) return rows.filter((r) => !r.academic_year_id);
  return rows.filter((r) => r.academic_year_id === yearId);
}

/** Core items (TOK/EE/CAS/IA) visible in a year: everything in the same DP cohort, so Year 2 sees Year 1 progress. */
export function coreForYear<T extends { cohort_id: string | null; academic_year_id: string | null }>(items: T[], year: Pick<AcademicYear, 'id' | 'cohort_id'> | null) {
  if (!year) return [];
  return items.filter((c) => (year.cohort_id ? c.cohort_id === year.cohort_id : c.academic_year_id === year.id));
}

export const YEAR_TABLES = YEAR_SCOPED;
