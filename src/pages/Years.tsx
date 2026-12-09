import { useEffect, useMemo, useState } from 'react';
import { Library, Plus, History, Upload, Archive, Lock, Unlock, Eye, Flag, Trash2, CalendarRange, Check, ChevronRight, AlertTriangle } from 'lucide-react';
import { Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Badge, Checkbox, cx, useDialogs, SubjectDot, IconButton } from '../components/ui';
import { DateField } from '../components/DateField';
import { useNav } from '../lib/nav';
import { useAllTable, useSettings, useYear, useNow, setViewYear } from '../lib/store';
import { api, db } from '../lib/api';
import { defaultPeriodTemplate } from '../../shared/periods';
import { PROGRAMME_LABEL, PROGRAMMES, REPORT_TYPE_LABEL, PERIOD_KINDS, DEFAULT_SUBJECTS, type AcademicYear, type AcademicPeriod } from '../../shared/schema';
import { reportGpa, SCHOOL_MYP_TABLE, historyRows, subjectAcrossYears } from '../../shared/grading';
import { addDays } from '../../shared/dates';
import { StartSemesterWizard, UndoSemesterButton, canStartNextSemester } from '../components/SemesterWizard';
import { activeSemester, yearSemesters } from '../../shared/semesters';

const COLORS = ['#4f46e5', '#db2777', '#ea580c', '#0284c7', '#7c3aed', '#059669', '#16a34a', '#0d9488', '#b45309', '#c026d3', '#dc2626', '#475569'];
const DP_GROUPS = ['Group 1: Studies in language and literature', 'Group 2: Language acquisition', 'Group 3: Individuals and societies', 'Group 4: Sciences', 'Group 5: Mathematics', 'Group 6: The arts'];

export function Years() {
  const { years, active, setView, year: viewed } = useYear();
  const periods = useAllTable('academic_periods');
  const reports = useAllTable('reports');
  const subjects = useAllTable('subjects');
  const { navigate } = useNav();
  const { toast, confirm } = useDialogs();
  const [wizard, setWizard] = useState(false);
  const [finishing, setFinishing] = useState<AcademicYear | null>(null);
  const [editYear, setEditYear] = useState<AcademicYear | null>(null);
  const [addPast, setAddPast] = useState(false);
  const [startSem, setStartSem] = useState(false);
  const sorted = [...years].sort((a, b) => b.start_date.localeCompare(a.start_date));
  return (
    <div>
      <PageHeader title="Academic History" subtitle="Each school year is its own workspace. Finished and previous years are kept read-only — nothing is ever deleted." actions={<><Button icon={History} onClick={() => setAddPast(true)}>Add previous academic year</Button><Button variant="primary" icon={Plus} onClick={() => setWizard(true)}>Start new academic year</Button></>} />
      {years.length > 0 && <HistoryCard />}
      {!years.length && <Empty icon={Library} title="No academic years yet" action={<Button variant="primary" onClick={() => setWizard(true)}>Set up this academic year</Button>} />}
      <div className="space-y-4">
        {sorted.map((y) => {
          const yp = periods.filter((p) => p.academic_year_id === y.id).sort((a, b) => a.start_date.localeCompare(b.start_date) || a.sort_order - b.sort_order);
          const yr = reports.filter((r) => r.academic_year_id === y.id && r.verified).sort((a, b) => (b.issue_date ?? '').localeCompare(a.issue_date ?? ''));
          const final = yr[0];
          const g = final ? reportGpa(final, y.programme, (id) => subjects.find((s) => s.id === id)?.credits ?? 1, SCHOOL_MYP_TABLE) : null;
          const isActive = y.id === active?.id;
          return (
            <Card key={y.id} title={<span className="flex items-center gap-2">{y.name} {isActive && <Badge tone="accent">Current</Badge>} {y.status === 'archived' && <Badge tone="muted">{y.unlocked ? 'Archived · unlocked' : 'Archived · read-only'}</Badge>} {y.needs_review && <Badge tone="warn">Check dates</Badge>}</span>}
              action={<div className="flex gap-1 flex-wrap">
                {!isActive && <Button size="sm" icon={Eye} onClick={() => (setView(y.id), navigate('today'))}>Open</Button>}
                {y.status === 'archived' && <Button size="sm" variant="ghost" icon={y.unlocked ? Lock : Unlock} onClick={async () => { if (!y.unlocked && !(await confirm({ title: `Unlock ${y.name} for corrections?`, message: 'Changes to archived years are allowed until you lock it again.', confirmLabel: 'Unlock' }))) return; await api.years.unlock(y.id, !y.unlocked); toast(y.unlocked ? 'Locked' : 'Unlocked for corrections'); }}>{y.unlocked ? 'Lock' : 'Unlock'}</Button>}
                {y.status !== 'archived' && <Button size="sm" variant="ghost" onClick={() => setEditYear(y)}>Edit</Button>}
                {isActive && viewed?.id === y.id && (() => { const ss = yearSemesters(yp, y.id); const act = activeSemester(y, yp); return canStartNextSemester(y, ss, act ? ss.indexOf(act) : -1) ? <Button size="sm" icon={CalendarRange} onClick={() => setStartSem(true)} data-testid="start-semester">Start {ss[1]?.name ?? 'Semester 2'}</Button> : null; })()}
                {isActive && viewed?.id === y.id && <UndoSemesterButton />}
                {isActive && <Button size="sm" icon={Flag} onClick={() => setFinishing(y)}>Finish year</Button>}
                {!isActive && y.status === 'planned' && <Button size="sm" onClick={() => api.years.activate(y.id)}>Make current</Button>}
              </div>}>
              <div className="grid sm:grid-cols-4 gap-3 text-[13px]">
                <div><div className="text-muted text-[12px]">Grade & programme</div>{y.grade_level} · {PROGRAMME_LABEL[y.programme]}{y.programme_year ? ` Year ${y.programme_year}` : ''}</div>
                <div><div className="text-muted text-[12px]">Dates</div>{y.start_date} → {y.end_date}</div>
                <div><div className="text-muted text-[12px]">Subjects</div>{subjects.filter((s) => s.academic_year_id === y.id && !s.archived).length}</div>
                <div><div className="text-muted text-[12px]">{final ? `GPA (${final.title})` : 'Reports'}</div>{g?.gpa !== undefined && g?.gpa !== null ? g.gpa.toFixed(2) : yr.length ? `${yr.length} verified` : '—'}</div>
              </div>
              {y.needs_review && <div className="text-[12.5px] text-warn mt-3 flex items-center gap-1.5"><AlertTriangle size={14} /> These dates were estimated when upgrading from version 1. Check them with “Edit”.</div>}
              <PeriodsEditor year={y} periods={yp} />
              {final && (
                <div className="mt-3 flex flex-wrap gap-1.5">{final.entries.map((e) => <span key={e.id} className="chip border border-line"><SubjectDot color={subjects.find((s) => s.id === e.subject_id)?.color} size={6} />{e.subject_name} {e.myp_grade ?? e.ib_grade ?? '–'}</span>)}</div>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[12.5px]">
                <span className="section-title mr-1">Reports</span>
                {reports.filter((r) => r.academic_year_id === y.id).sort((a, b) => (a.issue_date ?? '').localeCompare(b.issue_date ?? '')).map((r) => <button key={r.id} className="chip border border-line hover:bg-hover" onClick={() => navigate('reports', { open: r.id })}>{REPORT_TYPE_LABEL[r.report_type]}{!r.verified && ' · not verified'}{r.resource_id && ' · original'}</button>)}
                {(y.status !== 'archived' || y.unlocked) && <Button size="sm" variant="ghost" icon={Upload} onClick={() => navigate('reports', { import: '1', year: y.id })}>Add report</Button>}
              </div>
            </Card>
          );
        })}
      </div>
      {wizard && <NewYearWizard onClose={() => setWizard(false)} />}
      {finishing && <FinishYear year={finishing} onClose={() => setFinishing(null)} onStartNext={() => (setFinishing(null), setWizard(true))} />}
      {editYear && <EditYear y={editYear} onClose={() => setEditYear(null)} />}
      {addPast && <AddPastYear onClose={() => setAddPast(false)} />}
      {startSem && <StartSemesterWizard onClose={() => setStartSem(false)} />}
    </div>
  );
}

function EditYear({ y, onClose }: { y: AcademicYear; onClose: () => void }) {
  const [d, setD] = useState({ name: y.name, start_date: y.start_date, end_date: y.end_date, grade_level: y.grade_level, school: y.school });
  const { toast } = useDialogs();
  return (
    <Modal open onClose={onClose} title={`Edit ${y.name}`} width={480} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => { try { await db.update('academic_years', y.id, { ...d, needs_review: false }); toast('Saved'); onClose(); } catch (e: any) { toast(e.message, 'danger'); } }}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Name"><Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Starts"><Input type="date" value={d.start_date} onChange={(e) => setD({ ...d, start_date: e.target.value })} /></Field><Field label="Ends"><Input type="date" value={d.end_date} onChange={(e) => setD({ ...d, end_date: e.target.value })} /></Field></div>
        <div className="grid grid-cols-2 gap-3"><Field label="Grade level"><Input value={d.grade_level} onChange={(e) => setD({ ...d, grade_level: e.target.value })} /></Field><Field label="School"><Input value={d.school} onChange={(e) => setD({ ...d, school: e.target.value })} /></Field></div>
      </div>
    </Modal>
  );
}

function PeriodsEditor({ year, periods }: { year: AcademicYear; periods: AcademicPeriod[] }) {
  const { toast, confirm } = useDialogs();
  const locked = year.status === 'archived' && !year.unlocked;
  const [edit, setEdit] = useState<Partial<AcademicPeriod> | null>(null);
  return (
    <div className="mt-4">
      <div className="flex items-center justify-between mb-1.5"><span className="section-title">Reporting periods</span>{!locked && <div className="flex gap-1">{!periods.length && <Button size="sm" variant="soft" onClick={async () => { const tpl = defaultPeriodTemplate(year.start_date, year.end_date); const ids = new Map<string, string>(); for (const p of tpl) { const r = await db.create('academic_periods', { academic_year_id: year.id, name: p.name, kind: p.kind, start_date: p.start_date, end_date: p.end_date, parent_id: p.parent ? ids.get(p.parent) ?? null : null }); ids.set(p.key, r.id); } toast('Template added — adjust the dates to your school calendar'); }}>Add typical template</Button>}<Button size="sm" variant="ghost" icon={Plus} onClick={() => setEdit({ academic_year_id: year.id, kind: 'interim', start_date: year.start_date, end_date: addDays(year.start_date, 90) })}>Period</Button></div>}</div>
      {periods.length ? (
        <div className="space-y-1">
          {periods.map((p) => (
            <div key={p.id} className={cx('flex items-center gap-2 text-[12.5px] px-2 py-1.5 rounded-md hover:bg-hover', p.parent_id && 'ml-5')}>
              <Badge tone={p.kind === 'exam_season' ? 'danger' : p.kind === 'semester' ? 'accent' : 'muted'}>{p.kind.replace('_', ' ')}</Badge>
              <span className="flex-1">{p.name}</span>
              <span className="text-muted tabular">{p.start_date} → {p.end_date}{p.report_date ? ` · report ${p.report_date}` : ''}</span>
              {!locked && <><button className="text-accent text-[12px]" onClick={() => setEdit(p)}>Edit</button><IconButton icon={Trash2} label="Delete period" onClick={async () => (await confirm({ title: `Delete ${p.name}?`, message: 'Records in this period become unassigned (they are not deleted).', danger: true, confirmLabel: 'Delete' })) && db.remove('academic_periods', p.id)} /></>}
            </div>
          ))}
        </div>
      ) : (
        <div className="text-[12.5px] text-subtle">No periods yet. Interims can sit inside semesters — overlapping reporting windows are supported, and work is never counted twice.</div>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit period' : 'Add period'} width={460} footer={<><Button onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" disabled={!edit?.name?.trim()} onClick={async () => { try { edit!.id ? await db.update('academic_periods', edit!.id, edit!) : await db.create('academic_periods', edit!); setEdit(null); } catch (e: any) { toast(e.message, 'danger'); } }}>Save</Button></>}>
        {edit && <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3"><Field label="Name"><Input value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Interim 1" /></Field><Field label="Type"><Select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as any })}>{PERIOD_KINDS.map((k) => <option key={k} value={k}>{k.replace('_', ' ')}</option>)}</Select></Field></div>
          <div className="grid grid-cols-2 gap-3"><Field label="Starts"><Input type="date" value={edit.start_date} onChange={(e) => setEdit({ ...edit, start_date: e.target.value })} /></Field><Field label="Ends"><Input type="date" value={edit.end_date} onChange={(e) => setEdit({ ...edit, end_date: e.target.value })} /></Field></div>
          <Field label="Part of (optional)" hint="An interim is usually part of a semester."><Select value={edit.parent_id ?? ''} onChange={(e) => setEdit({ ...edit, parent_id: e.target.value || null })}><option value="">None</option>{periods.filter((p) => p.id !== edit.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
          <Field label="Report date (optional)"><Input type="date" value={edit.report_date ?? ''} onChange={(e) => setEdit({ ...edit, report_date: e.target.value || null })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}

function FinishYear({ year, onClose, onStartNext }: { year: AcademicYear; onClose: () => void; onStartNext: () => void }) {
  const [summary, setSummary] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const { navigate } = useNav();
  const { toast } = useDialogs();
  useEffect(() => void api.years.summary(year.id).then(setSummary), [year.id]);
  const u = summary?.unresolved;
  return (
    <Modal open onClose={onClose} title={`Finish ${year.name}`} width={600} footer={done ? <><Button onClick={onClose}>Close</Button><Button variant="primary" onClick={onStartNext}>Start the next academic year</Button></> : <><Button onClick={onClose}>Not yet</Button><Button variant="primary" disabled={busy || !summary} onClick={async () => { setBusy(true); try { const r = await api.years.finish(year.id); setDone(r.backup); setViewYear(null); } catch (e: any) { toast(e.message, 'danger'); } finally { setBusy(false); } }}>{busy ? 'Backing up and archiving…' : 'Back up and archive year'}</Button></>}>
      {done ? (
        <div className="text-[13.5px] space-y-2"><div className="flex items-center gap-2 text-ok font-medium"><Check size={16} /> {year.name} is archived.</div><p className="text-muted">Everything is kept under Academic History (read-only). A verified full backup was saved first:</p><code className="text-[12px] break-all">{done}</code></div>
      ) : !summary ? (
        <div className="text-muted text-[13px]">Preparing summary…</div>
      ) : (
        <div className="space-y-4 text-[13px]">
          <p className="text-muted">Finishing archives the whole year — subjects, grades, tasks, timetables, reports, notes, study sessions and files. It stays available read-only under Academic History and is removed from everyday views. Nothing is deleted. A verified backup is created first.</p>
          <div className="grid grid-cols-3 gap-2">{Object.entries(summary.counts).filter(([, n]) => (n as number) > 0).map(([t, n]) => <div key={t} className="bg-hover rounded-md px-2 py-1 text-[12px]"><span className="text-muted">{t.replace('_', ' ')}</span> <b>{n as number}</b></div>)}</div>
          {(u.openAssignments.length > 0 || u.unclassified > 0 || u.withoutPeriod > 0 || u.unfinishedCore.length > 0) && (
            <div className="rounded-xl border border-warn/30 bg-warn/[0.06] p-3 space-y-1.5">
              <div className="font-medium text-warn flex items-center gap-1.5"><AlertTriangle size={14} /> Review before archiving (optional)</div>
              {u.openAssignments.length > 0 && <div>{u.openAssignments.length} unfinished task(s): {u.openAssignments.slice(0, 5).map((a: any) => <button key={a.id} className="underline mr-2" onClick={() => (onClose(), navigate('task', { id: a.id }))}>{a.title}</button>)}</div>}
              {u.unclassified > 0 && <div>{u.unclassified} record(s) not classified as summative/formative — <button className="underline" onClick={() => (onClose(), navigate('grades', { tab: 'review' }))}>review</button></div>}
              {u.withoutPeriod > 0 && <div>{u.withoutPeriod} grade(s) without a period</div>}
              {u.unfinishedCore.length > 0 && <div>{u.unfinishedCore.length} IB core item(s) still in progress (they carry forward to DP Year 2)</div>}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

interface SubjDraft { name: string; color: string; teacher: string; level: 'HL' | 'SL' | null; group: string; continues: string | null; copyResources: boolean }

function NewYearWizard({ onClose }: { onClose: () => void }) {
  const { years, active } = useYear();
  const allSubjects = useAllTable('subjects');
  const { today } = useNow();
  const settings = useSettings();
  const { toast } = useDialogs();
  const { navigate } = useNav();
  const last = [...years].sort((a, b) => b.end_date.localeCompare(a.end_date))[0];
  const lastGrade = Number(last?.grade_level.match(/\d+/)?.[0] ?? 9);
  const y1 = last ? +last.end_date.slice(0, 4) : today.slice(5) >= '07' ? +today.slice(0, 4) : +today.slice(0, 4) - 1;
  const [step, setStep] = useState(0);
  const [d, setD] = useState(() => ({
    name: `${y1}–${y1 + 1}`,
    grade_level: `Grade ${last ? lastGrade + 1 : 10}`,
    programme: (last ? (lastGrade + 1 >= 11 ? 'ibdp' : last.programme) : 'myp') as AcademicYear['programme'],
    programme_year: (last ? (last.programme === 'ibdp' ? (last.programme_year ?? 1) + 1 : lastGrade + 1 >= 11 ? 1 : (last.programme_year ?? 4) + 1) : 5) as number | null,
    start_date: `${y1}-08-01`,
    end_date: `${y1 + 1}-06-30`,
    school: last?.school ?? settings.profile.school,
    periods: defaultPeriodTemplate(`${y1}-08-01`, `${y1 + 1}-06-30`) as any[],
  }));
  const prevSubjects = allSubjects.filter((s) => s.academic_year_id === last?.id && !s.archived);
  const [subs, setSubs] = useState<SubjDraft[]>(() =>
    d.programme === 'ibdp' && last?.programme !== 'ibdp'
      ? []
      : prevSubjects.map((s, i) => ({ name: s.name, color: s.color, teacher: '', level: s.level, group: s.subject_group, continues: s.id, copyResources: false })),
  );
  const [newName, setNewName] = useState('');
  const activeBlocks = active && active.status === 'active';
  const steps = ['Year', 'Programme', 'Dates', 'Periods', 'Subjects', 'Confirm'];
  const dp = d.programme === 'ibdp';
  useEffect(() => setD((x) => ({ ...x, periods: defaultPeriodTemplate(x.start_date, x.end_date) })), [d.start_date, d.end_date]);
  const create = async () => {
    try {
      const y = await api.years.start({
        name: d.name, start_date: d.start_date, end_date: d.end_date, grade_level: d.grade_level, programme: d.programme, programme_year: d.programme_year, school: d.school,
        periods: d.periods,
        subjects: subs.map((s, i) => ({ name: s.name, color: s.color, teacher: s.teacher, level: dp ? s.level : null, subject_group: s.group, continues_subject_id: s.continues, ...(dp ? { active_criteria: ['A', 'B', 'C', 'D'] } : {}) })),
        copy_resources_from: subs.filter((s) => s.copyResources && s.continues).map((s) => s.continues),
      });
      setViewYear(null);
      toast(`${y.name} is ready`);
      onClose();
      navigate('timetable', { import: '1' });
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  return (
    <Modal open onClose={onClose} title="Start a new academic year" width={680} footer={<div className="flex w-full justify-between"><Button variant="ghost" disabled={!step} onClick={() => setStep(step - 1)}>Back</Button><div className="flex gap-2">{step < steps.length - 1 ? <Button variant="primary" disabled={step === 0 && !!activeBlocks} onClick={() => setStep(step + 1)}>Continue <ChevronRight size={14} /></Button> : <Button variant="primary" onClick={create}>Create and activate</Button>}</div></div>}>
      <div className="flex gap-1.5 mb-5">{steps.map((s, i) => <div key={s} className={cx('h-1.5 flex-1 rounded-full', i <= step ? 'bg-accent' : 'bg-line')} title={s} />)}</div>
      {step === 0 && (
        <div className="space-y-4">
          {activeBlocks && <div className="rounded-xl border border-warn/30 bg-warn/[0.06] p-3 text-[13px]"><b>{active!.name}</b> is still the current year. Finish it first (Academic History → Finish year) so the new year starts as a fresh workspace.</div>}
          <div className="grid grid-cols-2 gap-3"><Field label="Academic year"><Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field><Field label="Grade level"><Select value={d.grade_level} onChange={(e) => setD({ ...d, grade_level: e.target.value })}>{[6, 7, 8, 9, 10, 11, 12].map((g) => <option key={g}>Grade {g}</option>)}</Select></Field></div>
          <Field label="School"><Input value={d.school} onChange={(e) => setD({ ...d, school: e.target.value })} /></Field>
        </div>
      )}
      {step === 1 && (
        <div className="space-y-3">
          {(['myp', 'ibdp', 'general', 'custom'] as const).map((p) => (
            <button key={p} onClick={() => setD({ ...d, programme: p, programme_year: p === 'ibdp' ? (last?.programme === 'ibdp' ? 2 : 1) : p === 'myp' ? Math.min(5, d.programme_year ?? 5) : null })} className={cx('w-full text-left card p-3 border-2', d.programme === p ? 'border-accent' : 'border-transparent')}>
              <div className="font-medium">{PROGRAMME_LABEL[p]}</div>
              <div className="text-[12.5px] text-muted">{p === 'ibdp' ? 'Six subjects (HL/SL), TOK, EE, CAS, internal assessments, predicted grades. IB core tools turn on.' : p === 'myp' ? 'Criteria A–D, converted with your school’s MYP table.' : 'Use your own grading set-up.'}</div>
            </button>
          ))}
          {(d.programme === 'ibdp' || d.programme === 'myp') && <Field label="Programme year"><Select value={d.programme_year ?? 1} onChange={(e) => setD({ ...d, programme_year: +e.target.value })}>{(d.programme === 'ibdp' ? [1, 2] : [1, 2, 3, 4, 5]).map((n) => <option key={n} value={n}>Year {n}</option>)}</Select></Field>}
          {dp && last?.programme === 'ibdp' && <div className="text-[12.5px] text-ok">Continuing the IB Diploma: your Extended Essay, CAS, TOK and internal assessment progress carries forward automatically.</div>}
          {dp && last?.programme !== 'ibdp' && <div className="text-[12.5px] text-muted">Your MYP years stay exactly as they are (with MYP grading). The new year starts fresh with Diploma grading.</div>}
        </div>
      )}
      {step === 2 && (
        <div className="grid grid-cols-2 gap-4">
          <DateField label="First day of school" value={d.start_date} onChange={(v) => v && setD({ ...d, start_date: v })} showTime={false} />
          <DateField label="Last day of school" value={d.end_date} onChange={(v) => v && setD({ ...d, end_date: v })} showTime={false} />
        </div>
      )}
      {step === 3 && (
        <div className="space-y-2">
          <p className="text-[13px] text-muted">A typical template — adjust every date to your school calendar (you can also change them later).</p>
          {d.periods.map((p, i) => (
            <div key={p.key} className={cx('grid grid-cols-[1fr_140px_140px_28px] gap-2 items-center', p.parent && 'ml-5')}>
              <Input className="!h-8" value={p.name} onChange={(e) => setD({ ...d, periods: d.periods.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
              <Input className="!h-8" type="date" value={p.start_date} onChange={(e) => setD({ ...d, periods: d.periods.map((x, j) => (j === i ? { ...x, start_date: e.target.value } : x)) })} />
              <Input className="!h-8" type="date" value={p.end_date} onChange={(e) => setD({ ...d, periods: d.periods.map((x, j) => (j === i ? { ...x, end_date: e.target.value } : x)) })} />
              <IconButton icon={Trash2} label="Remove" onClick={() => setD({ ...d, periods: d.periods.filter((_, j) => j !== i).map((x) => (x.parent === p.key ? { ...x, parent: null } : x)) })} />
            </div>
          ))}
        </div>
      )}
      {step === 4 && (
        <div className="space-y-3">
          {dp && <div className="text-[12.5px] text-muted">Choose your six Diploma subjects and their level. Subjects that continue an earlier one keep its history link.</div>}
          {subs.map((s, i) => (
            <div key={i} className="grid grid-cols-[18px_1fr_150px_auto] gap-2 items-center">
              <input type="color" value={s.color} onChange={(e) => setSubs(subs.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} className="h-5 w-5 rounded" aria-label="Colour" />
              <Input className="!h-8" value={s.name} onChange={(e) => setSubs(subs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <Input className="!h-8" value={s.teacher} placeholder="Teacher" onChange={(e) => setSubs(subs.map((x, j) => (j === i ? { ...x, teacher: e.target.value } : x)))} />
              <div className="flex items-center gap-1">
                {dp && <Select className="!h-8 !w-20" value={s.level ?? ''} onChange={(e) => setSubs(subs.map((x, j) => (j === i ? { ...x, level: (e.target.value || null) as any } : x)))} aria-label="Level"><option value="">–</option><option>HL</option><option>SL</option></Select>}
                {dp && <Select className="!h-8 !w-28" value={s.group} onChange={(e) => setSubs(subs.map((x, j) => (j === i ? { ...x, group: e.target.value } : x)))} aria-label="Group"><option value="">Group…</option>{DP_GROUPS.map((g) => <option key={g} value={g}>{g.split(':')[0]}</option>)}</Select>}
                <IconButton icon={Trash2} label="Remove" onClick={() => setSubs(subs.filter((_, j) => j !== i))} />
              </div>
              {s.continues && <label className="col-start-2 col-span-3 text-[12px] text-muted flex items-center gap-1.5 -mt-1"><input type="checkbox" checked={s.copyResources} onChange={(e) => setSubs(subs.map((x, j) => (j === i ? { ...x, copyResources: e.target.checked } : x)))} /> Copy notes and resources from last year’s {allSubjects.find((x) => x.id === s.continues)?.name}</label>}
            </div>
          ))}
          <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), newName.trim() && setSubs([...subs, { name: newName.trim(), color: COLORS[subs.length % COLORS.length], teacher: '', level: dp ? 'SL' : null, group: '', continues: null, copyResources: false }]), setNewName(''))}>
            <Input className="!h-8" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={dp ? 'e.g. Chemistry, Mathematics: Analysis and Approaches' : 'Add a subject'} />
            <Button size="sm" type="submit" icon={Plus}>Add</Button>
          </form>
          {prevSubjects.length > 0 && <div className="flex flex-wrap gap-1.5"><span className="text-[12px] text-muted">Continue from last year:</span>{prevSubjects.filter((p) => !subs.some((s) => s.continues === p.id)).map((p) => <button key={p.id} className="chip border border-line text-muted hover:bg-hover" onClick={() => setSubs([...subs, { name: p.name, color: p.color, teacher: '', level: dp ? 'SL' : null, group: '', continues: p.id, copyResources: false }])}>+ {p.name}</button>)}</div>}
          {!dp && !prevSubjects.length && !subs.length && <div className="flex flex-wrap gap-1.5">{DEFAULT_SUBJECTS.map((x) => <button key={x.name} className="chip border border-line text-muted hover:bg-hover" onClick={() => setSubs([...subs, { name: x.name, color: x.color, teacher: '', level: null, group: '', continues: null, copyResources: false }])}>+ {x.name}</button>)}</div>}
        </div>
      )}
      {step === 5 && (
        <div className="space-y-2 text-[13.5px]">
          <div><b>{d.name}</b> · {d.grade_level} · {PROGRAMME_LABEL[d.programme]}{d.programme_year ? ` Year ${d.programme_year}` : ''}</div>
          <div className="text-muted">{d.start_date} → {d.end_date} · {d.periods.length} periods · {subs.length} subjects</div>
          <div className="text-muted">Grading: {dp ? 'IB Diploma (school IB reporting conversion; official IB grades kept as whole numbers)' : 'MYP criteria with your school’s conversion table'}.</div>
          <div className="text-muted">After creating it you’ll be taken to import your new timetable (you can skip that).</div>
        </div>
      )}
    </Modal>
  );
}
export { CalendarRange, Archive };


/** Year-by-year official GPA, cumulative GPA by the school rule, and each subject's official grade across years. */
function HistoryCard() {
  const years = useAllTable('academic_years');
  const reports = useAllTable('reports');
  const subjects = useAllTable('subjects');
  const settings = useSettings();
  const [bySubject, setBySubject] = useState(false);
  const rows = historyRows(years, reports, (id) => subjects.find((s) => s.id === id)?.credits ?? 1, settings.grading.gpa_from_grade, SCHOOL_MYP_TABLE);
  const matrix = subjectAcrossYears(rows);
  if (!rows.some((r) => r.reports.length)) return <div className="card px-4 py-3 mb-4 text-[12.5px] text-muted">Add the official reports of each year (Add report on a year below) to see GPA progression and compare subjects across years. Only official reports are used here.</div>;
  const f = (n: number | null) => (n === null ? '—' : n.toFixed(2));
  return (
    <Card title="Official results by year" className="mb-4" action={<div className="flex gap-1"><Button size="sm" variant={bySubject ? 'ghost' : 'soft'} onClick={() => setBySubject(false)}>GPA</Button><Button size="sm" variant={bySubject ? 'soft' : 'ghost'} onClick={() => setBySubject(true)}>Subjects</Button></div>}>
      <div className="overflow-x-auto">
        {!bySubject ? (
          <table className="w-full text-[12.5px]">
            <thead><tr className="text-left text-muted"><th className="py-1 pr-3 font-medium">Year</th><th className="pr-3 font-medium">Report used</th><th className="pr-3 font-medium">Year GPA</th><th className="pr-3 font-medium">Printed on report</th><th className="font-medium">Cumulative GPA</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.year.id} className="border-t border-line"><td className="py-1.5 pr-3">{r.year.name} <span className="text-subtle">{r.year.grade_level}</span></td><td className="pr-3">{r.report ? REPORT_TYPE_LABEL[r.report.report_type] : <span className="text-subtle">none</span>}</td><td className="pr-3 tabular">{f(r.gpa)}</td><td className="pr-3 tabular">{f(r.official_gpa)}</td><td className="tabular font-medium">{f(r.cumulative)}</td></tr>)}</tbody>
          </table>
        ) : (
          <table className="w-full text-[12.5px]">
            <thead><tr className="text-left text-muted"><th className="py-1 pr-3 font-medium">Subject</th>{rows.map((r) => <th key={r.year.id} className="pr-3 font-medium">{r.year.grade_level || r.year.name}</th>)}</tr></thead>
            <tbody>{matrix.map((m) => <tr key={m.name} className="border-t border-line"><td className="py-1.5 pr-3">{m.name}</td>{m.cells.map((c, i) => <td key={i} className="pr-3 tabular">{c ? <>{c.grade ?? '—'}{c.system && <span className="text-subtle text-[11px]"> {c.system === 'ib' ? 'IB' : 'MYP'}</span>}{c.mined !== null && <span className="text-subtle text-[11px]"> · {c.mined}</span>}</> : <span className="text-subtle">—</span>}</td>)}</tr>)}</tbody>
          </table>
        )}
      </div>
      <div className="text-[11.5px] text-subtle mt-2">Official grades from verified reports only; one report per year (the most final, unless you chose one), so interim and semester reports are never counted twice. Cumulative GPA counts from Grade {settings.grading.gpa_from_grade} (Settings → Grading). MYP and IB grades stay in their own scale.</div>
    </Card>
  );
}

/** A past school year kept for its reports: it does not become the current year and never notifies. */
function AddPastYear({ onClose }: { onClose: () => void }) {
  const { years, active } = useYear();
  const { toast } = useDialogs();
  const earliest = [...years].sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
  const startY = +(earliest?.start_date ?? active?.start_date ?? new Date().toISOString()).slice(0, 4) - 1;
  const [d, setD] = useState({ name: `${startY}–${startY + 1}`, grade_level: '', programme: 'myp' as AcademicYear['programme'], school: active?.school ?? '', start_date: `${startY}-08-15`, end_date: `${startY + 1}-06-15`, periods: true });
  const overlap = years.find((y) => y.start_date <= d.end_date && d.start_date <= y.end_date);
  const save = async () => {
    try {
      const y = await db.create('academic_years', { name: d.name, grade_level: d.grade_level, programme: d.programme, school: d.school, start_date: d.start_date, end_date: d.end_date, status: 'archived', unlocked: true, archived_at: new Date().toISOString() });
      if (d.periods) {
        const ids = new Map<string, string>();
        for (const p of defaultPeriodTemplate(d.start_date, d.end_date)) { const r = await db.create('academic_periods', { academic_year_id: y.id, name: p.name, kind: p.kind, start_date: p.start_date, end_date: p.end_date, parent_id: p.parent ? ids.get(p.parent) ?? null : null }); ids.set(p.key, r.id); }
      }
      toast(`${d.name} added — the current year is unchanged`);
      onClose();
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  return (
    <Modal open onClose={onClose} title="Add previous academic year" description="For reports from earlier years. The current year stays current; nothing needs to be finished first." width={520} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!d.name.trim() || d.end_date <= d.start_date} onClick={save}>Add year</Button></>}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3"><Field label="Name"><Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field><Field label="Grade level"><Input value={d.grade_level} placeholder="e.g. Grade 9" onChange={(e) => setD({ ...d, grade_level: e.target.value })} /></Field></div>
        <div className="grid grid-cols-2 gap-3"><Field label="Programme"><Select value={d.programme} onChange={(e) => setD({ ...d, programme: e.target.value as any })}>{PROGRAMMES.map((p) => <option key={p} value={p}>{PROGRAMME_LABEL[p]}</option>)}</Select></Field><Field label="School"><Input value={d.school} onChange={(e) => setD({ ...d, school: e.target.value })} /></Field></div>
        <div className="grid grid-cols-2 gap-3"><Field label="First day"><Input type="date" value={d.start_date} onChange={(e) => setD({ ...d, start_date: e.target.value })} /></Field><Field label="Last day"><Input type="date" value={d.end_date} onChange={(e) => setD({ ...d, end_date: e.target.value })} /></Field></div>
        <Checkbox checked={d.periods} onChange={(v) => setD({ ...d, periods: v })} label="Add the usual reporting periods (Interim 1, Semester 1, Interim 2, Semester 2) — adjust later" />
        {overlap && <div className="text-[12.5px] text-warn flex gap-1.5"><AlertTriangle size={14} /> These dates overlap {overlap.name}. Check them before adding.</div>}
        <div className="text-[12px] text-subtle">The year is kept as a past year: it opens read-only from the year menu, has no timetable or tasks, and never sends notifications. It stays unlocked so you can add its reports; lock it when you are done.</div>
      </div>
    </Modal>
  );
}
