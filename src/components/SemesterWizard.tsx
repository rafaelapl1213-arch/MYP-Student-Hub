import { useMemo, useState } from 'react';
import { Check, FileUp, Undo2, ShieldCheck } from 'lucide-react';
import { Button, Checkbox, Field, Input, Modal, Badge, cx, useDialogs } from './ui';
import { useAllTable, useNow, useSubjects, useTable, useSemester, useCountedAssessments } from '../lib/store';
import { api } from '../lib/api';
import { useNav } from '../lib/nav';
import { useGradeOptions } from '../pages/GradesHome';
import { predictSubject, reportGpa, SCHOOL_MYP_TABLE } from '../../shared/grading';
import { semesterAssessments, transitionReview, yearSemesters, reportSemesterId } from '../../shared/semesters';
import { usableReport } from '../../shared/gpa';

type Step = 'summary' | 'date' | 'review' | 'done';

/**
 * Start Semester 2 — always a deliberate action by the student, never triggered by a date. Semester 1 is kept
 * exactly as it is (grades, evidence, confirmations, reports); subjects and the Week A/B timetables are not
 * recreated; Semester 2 criteria start unassessed. Records dated after the chosen start date are reviewed one by
 * one. Everything happens in one transaction and can be undone.
 */
export function StartSemesterWizard({ onClose }: { onClose: () => void }) {
  const { year, periods, semester } = useSemester();
  const { active: subjects } = useSubjects();
  const all = useCountedAssessments();
  const rawAssessments = useTable('assessments');
  const assignments = useTable('assignments');
  const reports = useAllTable('reports');
  const { table, opts } = useGradeOptions();
  const { today } = useNow();
  const { navigate } = useNav();
  const { toast } = useDialogs();
  const [step, setStep] = useState<Step>('summary');
  const [date, setDate] = useState(today);
  const [moves, setMoves] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ name: string; moved: number } | null>(null);

  const sems = year ? yearSemesters(periods, year.id) : [];
  const next = semester ? sems[sems.indexOf(semester) + 1] ?? null : null;
  const nextName = next?.name ?? `Semester ${Math.max(2, (semester ? sems.indexOf(semester) : 0) + 2)}`;
  const s1Rows = useMemo(() => (year && semester ? semesterAssessments(all, year, periods, semester.id) : []), [all, year, periods, semester]);
  const perSubject = subjects.map((s) => {
    const p = predictSubject(s1Rows, s, opts, table);
    return { s, myp: p.conversion.myp, total: p.conversion.total, max: p.conversion.max, count: s1Rows.filter((a) => a.subject_id === s.id && a.source !== 'hypothetical' && a.source !== 'estimate').length };
  });
  const s1Report = year && semester ? reports.filter((r) => r.academic_year_id === year.id && r.report_type === 'semester1' && usableReport(r) && reportSemesterId(r, periods) === semester.id)[0] ?? null : null;
  const s1Gpa = s1Report && year ? reportGpa(s1Report, year.programme, (id) => subjects.find((x) => x.id === id)?.credits ?? 1, (table as any) ?? SCHOOL_MYP_TABLE).gpa : null;
  const review = useMemo(() => (year && date ? transitionReview(year, periods, date, { assessments: rawAssessments, assignments }) : []), [year, periods, date, rawAssessments, assignments]);
  const dateError = !year || !semester ? 'No active semester.' : !date ? 'Choose a date.' : date <= semester.start_date ? `Choose a date after ${semester.name} began (${semester.start_date}).` : date > year.end_date ? `Choose a date before the academic year ends (${year.end_date}).` : null;

  if (!year || !semester) return null;
  const isMoved = (id: string, def: boolean) => moves[id] ?? def;
  const start = async () => {
    setBusy(true);
    try {
      const move = review.filter((r) => isMoved(r.id, r.move)).map(({ table, id }) => ({ table, id }));
      const keep = review.filter((r) => !isMoved(r.id, r.move)).map(({ table, id }) => ({ table, id }));
      const r = await api.semesters.start(year.id, { startDate: date, move, keep });
      setResult({ name: r.semester.name, moved: r.moved });
      setStep('done');
    } catch (e: any) {
      toast(e.message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const footer =
    step === 'summary' ? <><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => setStep('date')}>Continue</Button></>
    : step === 'date' ? <><Button onClick={() => setStep('summary')}>Back</Button><Button variant="primary" disabled={!!dateError} onClick={() => setStep('review')}>Continue</Button></>
    : step === 'review' ? <><Button onClick={() => setStep('date')}>Back</Button><Button variant="primary" disabled={busy} onClick={start} data-testid="confirm-start-semester">{busy ? 'Starting…' : `Start ${nextName}`}</Button></>
    : <Button variant="primary" onClick={onClose}>Done</Button>;

  return (
    <Modal open onClose={onClose} title={step === 'done' ? `${result?.name} started` : `Start ${nextName}`} width={640} footer={footer} description={step !== 'done' ? `Step ${['summary', 'date', 'review'].indexOf(step) + 1} of 3` : undefined}>
      {step === 'summary' && (
        <div className="space-y-4 text-[13px]" data-testid="semester-wizard-summary">
          <p className="text-muted">{semester.name} of {year.name} ({semester.start_date} → today). Here is what you have recorded so far — it is all kept.</p>
          <div className="rounded-xl border border-line divide-y divide-line">
            {perSubject.map(({ s, myp, total, max, count }) => (
              <div key={s.id} className="flex items-center gap-3 px-3 py-2">
                <span className="flex-1 font-medium">{s.name}</span>
                <span className="text-muted text-[12px] tabular">{count} result{count === 1 ? '' : 's'}</span>
                <span className="tabular w-24 text-right">{total !== null ? `${total}/${max}` : '—'}</span>
                <span className="w-16 text-right">{myp !== null ? <Badge tone="accent">MYP {myp}</Badge> : <span className="text-subtle">—</span>}</span>
              </div>
            ))}
            {!perSubject.length && <div className="px-3 py-2 text-muted">No subjects yet.</div>}
          </div>
          <div className="rounded-xl bg-hover px-3 py-2.5 flex items-center gap-3">
            {s1Report ? (
              <span><b>Official {semester.name} report GPA:</b> {s1Gpa !== null ? s1Gpa.toFixed(2) : 'not calculable from the report'} <span className="text-muted">({s1Report.title})</span></span>
            ) : (
              <>
                <span className="flex-1 text-muted">No official {semester.name} report imported. This is optional — you can add it now or later.</span>
                <Button size="sm" icon={FileUp} onClick={() => (onClose(), navigate('reports', { import: '1', year: year.id }))}>Import {semester.name} report</Button>
              </>
            )}
          </div>
          <p className="text-[12px] text-subtle">Grades above are estimates from your own records, not official grades.</p>
        </div>
      )}
      {step === 'date' && (
        <div className="space-y-4 text-[13px]">
          <Field label={`First day of ${nextName}`} hint={dateError ?? `${semester.name} will end on the day before.`}>
            <Input type="date" value={date} min={semester.start_date} max={year.end_date} onChange={(e) => setDate(e.target.value)} aria-label="Semester start date" />
          </Field>
          <div className="rounded-xl border border-line p-3 space-y-1.5">
            <div className="font-medium flex items-center gap-1.5"><ShieldCheck size={15} className="text-ok" /> What is kept</div>
            <ul className="list-disc pl-5 text-muted space-y-0.5">
              <li>Every {semester.name} grade, criterion level, teacher confirmation, report and piece of evidence.</li>
              <li>Your subjects (they are not recreated) and your Week A/B timetables.</li>
              <li>Tasks, meetings, events, notes, study history and companions.</li>
              <li>Assessments you already assigned to {nextName} stay there.</li>
            </ul>
            <div className="font-medium pt-2">What changes</div>
            <ul className="list-disc pl-5 text-muted space-y-0.5">
              <li>{nextName} criteria start unassessed — missing levels are never counted as zero.</li>
              <li>{semester.name} moves to the year’s history, where you can compare both semesters.</li>
              <li>You can undo this afterwards if the date was wrong.</li>
            </ul>
          </div>
        </div>
      )}
      {step === 'review' && (
        <div className="space-y-3 text-[13px]" data-testid="semester-wizard-review">
          {review.length ? (
            <>
              <p className="text-muted">These records are dated on or after {date}. Ticked ones move to {nextName}; unticked ones stay in {semester.name}.</p>
              <div className="rounded-xl border border-line divide-y divide-line max-h-72 overflow-y-auto">
                {review.map((r) => (
                  <div key={r.id} className="flex items-center gap-2 px-3 py-1.5">
                    <Checkbox checked={isMoved(r.id, r.move)} onChange={(v) => setMoves({ ...moves, [r.id]: v })} label={<span>{r.title} <span className="text-subtle">· {r.table === 'assessments' ? 'grade' : 'assessment task'}</span></span>} />
                    <span className="ml-auto tabular text-muted text-[12px]">{r.date}</span>
                    {!r.move && <Badge tone="muted">assigned to {semester.name}</Badge>}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="text-muted flex items-center gap-1.5"><Check size={15} className="text-ok" /> No grades or assessment tasks are dated on or after {date}, so nothing needs reviewing.</p>
          )}
          <div className="rounded-xl bg-hover px-3 py-2 text-[12.5px]">Starting <b>{nextName}</b> on <b>{date}</b>. {semester.name} ends the day before.</div>
        </div>
      )}
      {step === 'done' && result && (
        <div className="space-y-2 text-[13.5px]" data-testid="semester-wizard-done">
          <div className="flex items-center gap-2 text-ok font-medium"><Check size={16} /> {result.name} is now your current semester.</div>
          <p className="text-muted">{semester.name} is kept in this year’s history. {result.moved ? `${result.moved} record${result.moved === 1 ? '' : 's'} moved to ${result.name}.` : ''} If the date was wrong, use “Undo semester start” on the Academic Years page.</p>
        </div>
      )}
    </Modal>
  );
}

/** Undo the latest semester start (shown while one exists). */
export function UndoSemesterButton({ className }: { className?: string }) {
  const { year } = useSemester();
  const { toast, confirm } = useDialogs();
  const entry = year?.semester_log?.filter((e) => !e.undone_at).pop();
  const periods = useTable('academic_periods');
  if (!year || !entry || (year.status === 'archived' && !year.unlocked)) return null;
  const name = periods.find((p) => p.id === entry.semester_id)?.name ?? 'the semester';
  return (
    <Button size="sm" variant="ghost" icon={Undo2} className={cx(className)} onClick={async () => {
      if (!(await confirm({ title: `Undo starting ${name}?`, message: `${name} goes back to not started and every record moved by the switch returns to where it was. Grades you entered for ${name} afterwards are kept and assigned to it.`, confirmLabel: 'Undo' }))) return;
      try { const r = await api.semesters.undo(year.id); toast(`${name} start undone${r.restored ? ` — ${r.restored} record${r.restored === 1 ? '' : 's'} moved back` : ''}`); } catch (e: any) { toast(e.message, 'danger'); }
    }}>Undo semester start</Button>
  );
}

/** Banner + button for the Current Semester page. Never prompts by date alone; it only offers the action. */
export function canStartNextSemester(year: { status: string; unlocked?: boolean } | null, sems: { status: string | null }[], activeIdx: number) {
  if (!year || year.status === 'archived') return false;
  return activeIdx === 0 && !sems.slice(1).some((s) => s.status === 'active' || s.status === 'completed');
}
