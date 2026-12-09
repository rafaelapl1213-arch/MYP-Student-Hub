/**
 * 2.2.0 examination reports. An exam report is an official document (report_type 'exam') linked to its season,
 * semester, subjects and exams. It never enters a GPA. The student chooses, per subject, whether the result counts as
 * semester evidence: then exactly one assessment carries it — a new one, or an existing record the student already
 * entered (linked or updated), never both. Criterion levels are only ever taken from the report itself: an overall
 * grade is never turned into criteria.
 */
import type { Assessment, Exam, Report, ReportEntry } from './schema';
import type { SemesterDb } from './semesters';
import { uid } from './dates';

export type Contribution = 'none' | 'new' | 'link' | 'update';

export interface ExamReportInput {
  id?: string | null;
  academic_year_id: string;
  title: string;
  issue_date: string | null;
  season_id: string | null;
  /** Semester the results belong to. */
  period_id: string | null;
  resource_id: string | null;
  official_gpa?: number | null;
  entries: (ReportEntry & { exam_link?: string | null; contribution?: Contribution; existing_assessment?: string | null })[];
}

export const hasCriteria = (e: Pick<ReportEntry, 'criteria'>) => Object.values(e.criteria).some((v) => v !== null && v !== undefined);

/**
 * A record the student already entered for the same exam: linked to that exam, or same subject on the exam date.
 * Shown in the review so the student can link or update it instead of creating a duplicate.
 */
export function findManualDuplicate(entry: Pick<ReportEntry, 'subject_id' | 'exam_date'>, exam: Pick<Exam, 'id' | 'date' | 'assignment_id'> | null, assessments: Pick<Assessment, 'id' | 'subject_id' | 'date' | 'exam_id' | 'report_id' | 'source' | 'assignment_id'>[], reportId?: string | null): string | null {
  const own = assessments.filter((a) => a.subject_id === entry.subject_id && a.source === 'assessment' && (!a.report_id || a.report_id === reportId));
  const byExam = exam ? own.find((a) => a.exam_id === exam.id || (exam.assignment_id && a.assignment_id === exam.assignment_id)) : null;
  if (byExam) return byExam.id;
  const day = entry.exam_date ?? exam?.date ?? null;
  return day ? own.find((a) => a.date === day && !a.report_id)?.id ?? null : null;
}

export class ExamReportError extends Error {}

export function saveExamReport(db: SemesterDb, input: ExamReportInput) {
  for (const e of input.entries) {
    const c = e.contribution ?? 'none';
    if ((c === 'new' || c === 'update') && !hasCriteria(e)) throw new ExamReportError(`${e.subject_name}: the report shows no criterion levels, so it cannot be recorded as criterion evidence. Leave it as an official result only.`);
    if (c !== 'none' && !e.subject_id) throw new ExamReportError(`${e.subject_name}: choose the subject before counting it for the semester.`);
    if ((c === 'link' || c === 'update') && !e.existing_assessment) throw new ExamReportError(`${e.subject_name}: choose the record to link.`);
  }
  return db.transaction(() => {
    const prev = input.id ? (db.get('reports', input.id) as Report | null) : null;
    const base = { academic_year_id: input.academic_year_id, report_type: 'exam', title: input.title.trim() || 'Examination report', issue_date: input.issue_date, season_id: input.season_id, period_id: input.period_id, resource_id: input.resource_id ?? prev?.resource_id ?? null, official_gpa: input.official_gpa ?? null, verified: true, counts_for_gpa: false };
    const report = (prev ? db.update('reports', prev.id, base) : db.create('reports', { ...base, entries: [] })) as Report;
    const stats = { created: 0, linked: 0, updated: 0, withdrawn: 0 };
    const entries: ReportEntry[] = [];
    const keep = new Set<string>();
    for (const raw of input.entries) {
      const { exam_link, contribution, existing_assessment, ...e } = raw;
      const exam = exam_link ? (db.get('exams', exam_link) as Exam | null) : null;
      const c = contribution ?? 'none';
      const levels = { A: e.criteria.A ?? null, B: e.criteria.B ?? null, C: e.criteria.C ?? null, D: e.criteria.D ?? null };
      const date = e.exam_date ?? exam?.date ?? input.issue_date ?? new Date().toISOString().slice(0, 10);
      const title = exam?.title || `${e.subject_name} exam`;
      let assessment_id: string | null = null;
      if (c === 'new') {
        // Re-saving the same report updates the assessment it created earlier instead of adding a second one.
        const mine = e.assessment_id ? (db.get('assessments', e.assessment_id) as Assessment | null) : null;
        const row = { subject_id: e.subject_id, title, date, levels, classification: 'summative', source: 'assessment', period_id: input.period_id, academic_year_id: input.academic_year_id, report_id: report.id, exam_id: exam?.id ?? null, feedback: e.comment || '' };
        if (mine && mine.report_id === report.id) (db.update('assessments', mine.id, row), (assessment_id = mine.id));
        else (assessment_id = (db.create('assessments', row) as Assessment).id), stats.created++;
      } else if (c === 'link' || c === 'update') {
        const a = db.get('assessments', existing_assessment!) as Assessment | null;
        if (!a) throw new ExamReportError(`${e.subject_name}: the record to link no longer exists.`);
        db.update('assessments', a.id, { exam_id: exam?.id ?? a.exam_id ?? null, ...(c === 'update' ? { levels } : {}) });
        assessment_id = a.id;
        c === 'update' ? stats.updated++ : stats.linked++;
      }
      if (assessment_id) keep.add(assessment_id);
      if (exam && !exam.season_id && input.season_id) db.update('exams', exam.id, { season_id: input.season_id });
      entries.push({ ...e, id: e.id || uid(), contributes: c !== 'none', assessment_id });
    }
    // Results the student no longer counts: an assessment this report created is removed (the official result stays
    // on the report); a linked manual record is only unlinked, never deleted.
    for (const a of db.list('assessments', { where: { report_id: report.id } }) as Assessment[]) if (!keep.has(a.id)) (db.remove('assessments', a.id), stats.withdrawn++);
    db.update('reports', report.id, { entries });
    return { report: db.get('reports', report.id) as Report, ...stats };
  }, ['reports', 'assessments', 'exams']);
}

/** Mark a report as imported in error (or restore it). It is kept, but never used for GPA, comparisons or achievements;
 * assessments it created stop counting (they are removed and re-created if the report is restored). */
export function setReportInvalid(db: SemesterDb, id: string, invalid: boolean) {
  return db.transaction(() => {
    const r = db.get('reports', id) as Report | null;
    if (!r) throw new ExamReportError('Report not found.');
    let changed = 0;
    if (invalid) {
      for (const a of db.list('assessments', { where: { report_id: id } }) as Assessment[]) (db.remove('assessments', a.id), changed++);
      db.update('reports', id, { invalid: true, entries: r.entries.map((e) => (e.assessment_id && !db.get('assessments', e.assessment_id) ? { ...e, assessment_id: null } : e)) });
    } else {
      const entries = r.entries.map((e) => {
        if (!e.contributes || e.assessment_id || !e.subject_id || !hasCriteria(e)) return e;
        const a = db.create('assessments', { subject_id: e.subject_id, title: `${e.subject_name} exam`, date: e.exam_date ?? r.issue_date ?? new Date().toISOString().slice(0, 10), levels: { A: e.criteria.A, B: e.criteria.B, C: e.criteria.C, D: e.criteria.D }, classification: 'summative', source: 'assessment', period_id: r.period_id, academic_year_id: r.academic_year_id, report_id: r.id, feedback: e.comment || '' }) as Assessment;
        changed++;
        return { ...e, assessment_id: a.id };
      });
      db.update('reports', id, { invalid: false, entries });
    }
    return { changed };
  }, ['reports', 'assessments']);
}
