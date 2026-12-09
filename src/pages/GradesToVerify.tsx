import { useMemo, useState } from 'react';
import { AskAi } from '../components/AskAi';
import { AlertTriangle, MessageSquare, Check, Users, X, ExternalLink, ChevronDown } from 'lucide-react';
import { Button, Field, Input, Modal, Select, Textarea, cx, useDialogs } from '../components/ui';
import { useQuickAdd } from '../components/QuickAdd';
import { useNav } from '../lib/nav';
import { useNow, useSubjects, useTable, useYear, useSemester, useSemesterAssessments } from '../lib/store';
import { checkSemesterId } from '../../shared/semesters';
import { db } from '../lib/api';
import { verifySubject, verifyState, verificationApplies, boundaryMessage, VERIFY_LABEL, type SubjectVerification } from '../../shared/verify';
import { CRITERIA, type GradeCheck } from '../../shared/schema';
import { useGradeOptions } from './GradesHome';

/**
 * Grades to verify: uncertain criterion averages and results one point below the next grade boundary.
 * Amber, never red — these are not poor results. Estimates only; recorded levels and report grades are never changed.
 */
export function GradesToVerify() {
  const { active, get } = useSubjects();
  const { year } = useYear();
  const assessments = useSemesterAssessments();
  const { year: semYear, periods, semester } = useSemester();
  const allChecks = useTable('grade_checks');
  // A teacher confirmation belongs to its semester: a Semester 1 confirmation never decides Semester 2.
  const checks = useMemo(() => allChecks.filter((c) => !semester || !semYear || checkSemesterId(c, semYear, periods) === semester.id), [allChecks, semester, semYear, periods]);
  const { table, opts } = useGradeOptions();
  const [showHandled, setShowHandled] = useState(false);
  const rows = useMemo(() => {
    if (!verificationApplies(year?.programme)) return [];
    return active
      .map((s) => ({ s, v: verifySubject(assessments, s, opts, table) }))
      .filter((x): x is { s: (typeof active)[number]; v: SubjectVerification } => !!x.v)
      .map((x) => { const check = checks.find((c) => c.subject_id === x.s.id) ?? null; return { ...x, check, state: verifyState(x.v, check) }; });
  }, [active, assessments, checks, opts, table, year?.programme]);
  if (!rows.length) return null;
  const open = rows.filter((r) => r.state === 'recommended' || r.state === 'outdated');
  const handled = rows.filter((r) => !(r.state === 'recommended' || r.state === 'outdated'));
  return (
    <section className="rounded-xl border border-amber-400/50 bg-amber-50/60 dark:bg-amber-400/5 px-4 py-3" aria-labelledby="gtv-title" data-testid="grades-to-verify">
      <div className="flex items-center gap-2">
        <AlertTriangle size={16} className="text-amber-600 dark:text-amber-400" aria-hidden />
        <h2 id="gtv-title" className="font-semibold text-[14px]">Grades to verify</h2>
        <span className="text-[12px] text-muted">{open.length ? `${open.length} subject${open.length === 1 ? '' : 's'}` : 'All handled'}</span>
        {handled.length > 0 && <button className="ml-auto text-[12px] text-muted flex items-center gap-1" onClick={() => setShowHandled(!showHandled)} aria-expanded={showHandled}><ChevronDown size={13} className={cx(showHandled && 'rotate-180')} />{showHandled ? 'Hide' : 'Show'} handled ({handled.length})</button>}
      </div>
      <p className="text-[12px] text-muted mt-0.5">Calculated from your own records. Teachers decide final levels using professional judgement, so these are possibilities to clarify — not official grades and not something you are owed.</p>
      <div className="mt-2 space-y-2">
        {[...open, ...(showHandled ? handled : [])].map(({ s, v, check, state }) => <VerifyRow key={s.id} name={get(s.id)?.name ?? ''} subjectId={s.id} v={v} check={check} state={state} semesterId={semester?.id ?? null} />)}
      </div>
    </section>
  );
}

function VerifyRow({ name, subjectId, v, check, state, semesterId }: { name: string; subjectId: string; v: SubjectVerification; check: GradeCheck | null; state: ReturnType<typeof verifyState>; semesterId: string | null }) {
  const { navigate } = useNav();
  const quick = useQuickAdd();
  const { toast } = useDialogs();
  const { year } = useYear();
  const [confirming, setConfirming] = useState(false);
  const snapshot = { total: v.estimate.total, max: v.estimate.max, grade: v.estimate.myp, averages: Object.fromEntries(v.decimals.map((d) => [d.criterion, d.average])) };
  const setStatus = async (status: GradeCheck['status'], extra: Partial<GradeCheck> = {}) => {
    const row = { subject_id: subjectId, academic_year_id: year?.id ?? null, period_id: check?.period_id ?? semesterId, status, fingerprint: v.fingerprint, snapshot, ...extra };
    if (check) await db.update('grade_checks', check.id, row as any);
    else await db.create('grade_checks', row as any);
    toast(status === 'dismissed' ? 'Dismissed — it comes back if new evidence changes the calculation' : status === 'discussed' ? 'Marked as discussed' : 'Saved');
  };
  const higherGrade = v.boundary ? v.boundary.nextGrade : v.higher?.myp ?? null;
  const meetingNote = [
    ...v.decimals.map((d) => `Criterion ${d.criterion}: my calculated average is ${d.average.toFixed(2)} (between ${d.conservative} and ${d.higher}).`),
    v.boundary ? `My calculated total is ${v.boundary.total}/${v.boundary.max} (MYP ${v.boundary.grade}); Grade ${v.boundary.nextGrade} starts at ${v.boundary.nextMin}.` : '',
    'I would like to understand my current achievement levels and the evidence behind them.',
  ].filter(Boolean).join('\n');
  return (
    <div className={cx('rounded-lg border bg-panel px-3 py-2.5 text-[13px]', state === 'recommended' || state === 'outdated' ? 'border-amber-400/60' : 'border-line opacity-80')} data-subject={name}>
      <div className="flex items-start gap-2 flex-wrap">
        <div className="font-semibold">{name}</div>
        <span className="chip !h-5 text-[11px] border border-amber-400/60 text-amber-700 dark:text-amber-300"><AlertTriangle size={11} aria-hidden /> {VERIFY_LABEL[state]}</span>
        <div className="ml-auto text-[12px] text-muted tabular">Calculated estimate: {v.estimate.myp !== null ? `MYP ${v.estimate.myp}` : '—'}{v.estimate.total !== null ? ` (${v.estimate.total}/${v.estimate.max})` : ''}</div>
      </div>
      {v.decimals.length > 0 && (
        <div className="mt-1.5">
          <div className="text-[12px] font-medium text-amber-700 dark:text-amber-300">Decimal average — teacher verification recommended</div>
          <ul className="mt-0.5 space-y-0.5">
            {v.decimals.map((d) => <li key={d.criterion} className="tabular">Criterion {d.criterion} average <b>{d.average.toFixed(2)}</b> · conservative estimate {d.conservative} · higher possible outcome {d.higher}</li>)}
          </ul>
          {v.conservative?.myp != null && v.higher?.myp != null && v.conservative.myp !== v.higher.myp && <div className="text-[12px] text-muted">Grade with the conservative levels: MYP {v.conservative.myp} · with the higher levels: MYP {v.higher.myp}. Illustrative scenarios only.</div>}
        </div>
      )}
      {v.boundary && (
        <div className="mt-1.5">
          <div className="text-[12px] font-medium text-amber-700 dark:text-amber-300">One point below next grade boundary</div>
          <div>{boundaryMessage(v.boundary)}</div>
        </div>
      )}
      {check?.status === 'confirmed' && (
        <div className="mt-1.5 text-[12.5px]">Teacher-confirmed expectation: <b>{check.confirmed_grade ? `MYP ${check.confirmed_grade}` : Object.entries(check.confirmed_levels).map(([c, l]) => `${c} ${l}`).join(', ')}</b>{check.confirmed_on ? ` · ${check.confirmed_on}` : ''}{check.teacher ? ` · ${check.teacher}` : ''}{check.notes ? ` — ${check.notes}` : ''}. <span className="text-muted">The official grade is the one on your report card.</span></div>
      )}
      {state === 'outdated' && <div className="mt-1 text-[12px] text-amber-700 dark:text-amber-300">New evidence has been recorded since you last checked; the earlier conversation may no longer apply.</div>}
      <div className="flex flex-wrap gap-1.5 mt-2">
        <Button size="sm" variant="ghost" icon={ExternalLink} onClick={() => navigate('subject', { id: subjectId })}>View grade details</Button>
        <Button size="sm" variant="ghost" icon={MessageSquare} onClick={() => setStatus('discussed')}>Mark as discussed</Button>
        <Button size="sm" variant="ghost" icon={Check} onClick={() => setConfirming(true)}>Record teacher confirmation</Button>
        <AskAi prompt={`Help me prepare to talk to my ${name} teacher about my achievement levels: what evidence should I bring and what questions can I ask? (I am not asking for a higher grade.)`} ctx={['verify', 'subject']} subject={subjectId} label="Prepare with AI" />
        <Button size="sm" variant="ghost" icon={Users} onClick={() => quick.open('meeting', { title: `${name}: check my achievement levels`, subject_id: subjectId, notes: meetingNote, kind: 'teacher_meeting' })}>Schedule a meeting</Button>
        {state !== 'dismissed' && <Button size="sm" variant="ghost" icon={X} onClick={() => setStatus('dismissed')}>Dismiss</Button>}
        {check && state !== 'recommended' && <Button size="sm" variant="ghost" onClick={() => setStatus('open')}>Reopen</Button>}
      </div>
      {confirming && <ConfirmModal v={v} higherGrade={higherGrade} check={check} onClose={() => setConfirming(false)} onSave={(x) => setStatus('confirmed', x).then(() => setConfirming(false))} />}
    </div>
  );
}

function ConfirmModal({ v, higherGrade, check, onClose, onSave }: { v: SubjectVerification; higherGrade: number | null; check: GradeCheck | null; onClose: () => void; onSave: (x: Partial<GradeCheck>) => void }) {
  const { today } = useNow();
  const [grade, setGrade] = useState<string>(String(check?.confirmed_grade ?? ''));
  const [levels, setLevels] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(check?.confirmed_levels ?? {}).map(([k, x]) => [k, String(x)])));
  const [on, setOn] = useState(check?.confirmed_on ?? today);
  const [teacher, setTeacher] = useState(check?.teacher ?? '');
  const [notes, setNotes] = useState(check?.notes ?? '');
  const crits = v.decimals.length ? v.decimals.map((d) => d.criterion) : CRITERIA;
  return (
    <Modal open onClose={onClose} title="Record what your teacher said" description="Kept separately: your calculated average, recorded levels and report grades are not changed." width={480} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => onSave({ confirmed_grade: grade ? +grade : null, confirmed_levels: Object.fromEntries(Object.entries(levels).filter(([, x]) => x !== '').map(([k, x]) => [k, +x])), confirmed_on: on || null, teacher: teacher.trim(), notes: notes.trim() })}>Save</Button></>}>
      <div className="space-y-3 text-[13px]">
        <Field label="Expected MYP grade (optional)" hint={higherGrade ? `Your calculated estimate is MYP ${v.estimate.myp}; the next grade is ${higherGrade}.` : undefined}>
          <Select value={grade} onChange={(e) => setGrade(e.target.value)}><option value="">Not discussed</option>{[7, 6, 5, 4, 3, 2, 1].map((g) => <option key={g} value={g}>{g}</option>)}</Select>
        </Field>
        <div className="grid grid-cols-4 gap-2">
          {crits.map((c) => <Field key={c} label={`Criterion ${c}`}><Select value={levels[c] ?? ''} onChange={(e) => setLevels({ ...levels, [c]: e.target.value })} aria-label={`Confirmed level criterion ${c}`}><option value="">—</option>{[8, 7, 6, 5, 4, 3, 2, 1, 0].map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field>)}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><Input type="date" value={on ?? ''} onChange={(e) => setOn(e.target.value)} /></Field>
          <Field label="Teacher (optional)"><Input value={teacher} onChange={(e) => setTeacher(e.target.value)} /></Field>
        </div>
        <Field label="Notes (optional)"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
