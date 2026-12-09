import { useState } from 'react';
import { AskAi } from '../components/AskAi';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { subjectMarkdown, type ExportOptions } from '../../shared/export';
import { api } from '../lib/api';
import { Plus, BookOpen, Settings2, ListTodo, GraduationCap, NotebookPen, Layers, CalendarClock, Target, FileText } from 'lucide-react';
import { Button, Card, Empty, PageHeader, Field, Input, Modal, Select, useDialogs, Stat, Checkbox } from '../components/ui';
import { AssignmentRow } from '../components/items';
import { useEditors } from '../components/editors';
import { useNav } from '../lib/nav';
import { useNow, useSubjects, useTable, useSemesterAssessments } from '../lib/store';
import { db } from '../lib/api';
import { summariseSubject, STANDARD_BOUNDARIES, activeCriteria } from '../../shared/grades';
import { AssessmentTable, CriterionCharts, Simulator, GradeChip } from './Grades';
import { CRITERIA, type Subject } from '../../shared/schema';
import { humanDuration, wallMinutes, addDays } from '../../shared/dates';
import { fmtWall } from '../lib/format';
import { isOverdue } from '../../shared/insights';

export function SubjectPage({ id }: { id: string }) {
  const { get } = useSubjects();
  const s = get(id);
  const assignments = useTable('assignments').filter((a) => a.subject_id === id && !a.archived);
  const allAssessments = useTable('assessments');
  const assessments = useSemesterAssessments();
  const notes = useTable('notes').filter((n) => n.subject_id === id);
  const sessions = useTable('study_sessions').filter((x) => x.subject_id === id);
  const focus = useTable('focus_logs').filter((x) => x.subject_id === id);
  const exams = useTable('exams').filter((x) => x.subject_id === id);
  const decks = useTable('decks').filter((x) => x.subject_id === id);
  const resources = useTable('resources').filter((x) => x.subject_id === id);
  const goals = useTable('goals').filter((g) => g.subject_id === id);
  const { wall, today } = useNow();
  const ed = useEditors();
  const { navigate } = useNav();
  const [editing, setEditing] = useState(false);
  const [goal, setGoal] = useState('');
  const [exporting, setExporting] = useState(false);
  if (!s) return <Empty icon={BookOpen} title="Subject not found" />;
  const sum = summariseSubject(assessments, s);
  const open = assignments.filter((a) => a.status !== 'done');
  const studied = focus.filter((f) => f.kind === 'focus' && f.started_at.slice(0, 10) >= addDays(today, -30)).reduce((t, f) => t + f.focus_minutes, 0) + sessions.filter((x) => x.status === 'completed' && x.start.slice(0, 10) >= addDays(today, -30)).reduce((t, x) => t + (x.actual_minutes || wallMinutes(x.end) - wallMinutes(x.start)), 0);
  const upcomingSessions = sessions.filter((x) => x.status === 'planned' && x.end >= wall).sort((a, b) => a.start.localeCompare(b.start));

  return (
    <div>
      <PageHeader
        title={s.name}
        subtitle={[s.teacher && `Teacher: ${s.teacher}`, s.target_grade && `Target grade ${s.target_grade}`].filter(Boolean).join(' · ') || 'Subject workspace'}
        icon={BookOpen}
        color={s.color}
        actions={
          <>
            <Button icon={Settings2} variant="ghost" onClick={() => setEditing(true)}>Subject settings</Button>
            <AskAi prompt={`Help me make a plan to improve in ${s.name}. What should I focus on first?`} ctx={['subject']} subject={s.id} />
            <Button icon={FileText} variant="ghost" onClick={() => setExporting(true)}>Export for AI</Button>
            <Button icon={GraduationCap} onClick={() => ed.open({ kind: 'assessment', initial: { subject_id: s.id } })}>Record result</Button>
            <Button variant="primary" icon={Plus} onClick={() => ed.open({ kind: 'assignment', initial: { subject_id: s.id } })}>Assignment</Button>
          </>
        }
      />
      <div className="grid grid-cols-4 gap-3 mb-4">
        <div className="card px-4 py-3.5 flex items-center gap-3">
          <GradeChip g={sum.teacherGrade ?? sum.indicativeGrade} target={s.target_grade} size="lg" />
          <div>
            <div className="text-[12px] text-muted">{sum.teacherGrade !== null ? 'Teacher-confirmed' : 'Indicative grade'}</div>
            <div className="text-[12px] text-subtle">{sum.indicativeTotal !== null ? `Total ${sum.indicativeTotal}/${activeCriteria(s).length * 8}` : 'Not enough data'}</div>
          </div>
        </div>
        <Stat label="Open assignments" value={open.length} hint={`${open.filter((a) => isOverdue(a, wall)).length} overdue`} tone={open.some((a) => isOverdue(a, wall)) ? 'danger' : undefined} />
        <Stat label="Studied (30 days)" value={humanDuration(studied)} />
        <Stat label="Upcoming exams" value={exams.filter((e) => e.date >= today).length} hint={exams.filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0]?.date} />
      </div>

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-8 space-y-4">
          <Card title="Assignments" icon={ListTodo} action={<Button size="sm" variant="ghost" onClick={() => navigate('assignments', { subject: s.id })}>View all</Button>}>
            {assignments.length ? (
              <div className="-mx-1">{[...open, ...assignments.filter((a) => a.status === 'done').slice(0, 3)].slice(0, 10).map((a) => <AssignmentRow key={a.id} a={a} showSubject={false} />)}</div>
            ) : (
              <Empty compact icon={ListTodo} title="No assignments" />
            )}
          </Card>
          <Card title="Criterion performance" icon={GraduationCap}>
            <CriterionCharts s={s} assessments={assessments} />
            <div className="text-[12px] text-muted mt-3 space-y-0.5">{sum.explanation.map((e, i) => <p key={i}>{e}</p>)}</div>
          </Card>
          <Card title="Grade improvement simulator">
            <Simulator s={s} assessments={assessments} />
          </Card>
          <Card title="Assessment history">
            <AssessmentTable list={allAssessments.filter((a) => a.subject_id === s.id)} showSubject={false} />
          </Card>
        </div>
        <div className="col-span-4 space-y-4">
          <Card title="Criteria">
            <div className="space-y-2">
              {CRITERIA.filter((c) => activeCriteria(s).includes(c)).map((c) => {
                const cs = sum.criteria.find((x) => x.criterion === c);
                return (
                  <div key={c} className="flex items-center gap-2.5">
                    <span className="h-7 w-7 rounded-lg flex items-center justify-center text-[12px] font-semibold" style={{ background: s.color + '1f', color: s.color }}>{c}</span>
                    <span className="flex-1 text-[12.5px] leading-tight">{s.criteria_names[c]}</span>
                    <span className="text-[12.5px] tabular text-muted">{cs?.latest ?? '–'}</span>
                  </div>
                );
              })}
            </div>
          </Card>
          <Card title="Goals" icon={Target}>
            {goals.map((g) => (
              <div key={g.id} className="group flex items-center gap-2 py-1">
                <Checkbox checked={g.done} onChange={(v) => db.update('goals', g.id, { done: v })} strike label={g.title} color={s.color} />
                <button className="ml-auto opacity-0 group-hover:opacity-100 text-[11.5px] text-subtle hover:text-danger" onClick={() => db.remove('goals', g.id)}>Remove</button>
              </div>
            ))}
            <form onSubmit={(e) => (e.preventDefault(), goal.trim() && db.create('goals', { title: goal.trim(), subject_id: s.id }), setGoal(''))}>
              <Input className="!h-8 mt-1" placeholder="Add a goal, e.g. “Level 7 in Criterion B”" value={goal} onChange={(e) => setGoal(e.target.value)} />
            </form>
          </Card>
          <Card title="Study sessions" icon={CalendarClock} action={<Button size="sm" variant="ghost" icon={Plus} onClick={() => ed.open({ kind: 'session', initial: { subject_id: s.id, title: s.name + ' study' } })}>Plan</Button>}>
            {upcomingSessions.length ? upcomingSessions.slice(0, 5).map((x) => (
              <button key={x.id} onClick={() => ed.open({ kind: 'session', initial: x })} className="w-full text-left py-1.5 text-[12.5px] hover:text-accent">
                <div className="font-medium truncate">{x.title}</div>
                <div className="text-muted">{fmtWall(x.start)}</div>
              </button>
            )) : <div className="text-[13px] text-subtle">No upcoming sessions.</div>}
          </Card>
          <Card title="Notes & resources" icon={NotebookPen} action={<Button size="sm" variant="ghost" onClick={() => navigate('notes', { subject: s.id })}>Open</Button>}>
            {notes.slice(0, 5).map((n) => (
              <button key={n.id} onClick={() => navigate('notes', { id: n.id })} className="flex items-center gap-2 py-1 text-[13px] hover:text-accent w-full text-left"><FileText size={13} className="text-subtle" /><span className="truncate">{n.title}</span></button>
            ))}
            <div className="text-[12px] text-subtle mt-1">{notes.length} notes · {resources.length} files</div>
          </Card>
          <Card title="Revision" icon={Layers} action={<Button size="sm" variant="ghost" onClick={() => navigate('revision')}>Open</Button>}>
            {exams.map((e) => <div key={e.id} className="text-[13px] py-0.5">{e.title} <span className="text-muted">· {e.date}</span></div>)}
            {decks.map((d) => <div key={d.id} className="text-[13px] py-0.5">Deck: {d.name}</div>)}
            {!exams.length && !decks.length && <div className="text-[13px] text-subtle">No exams or flashcard decks.</div>}
          </Card>
        </div>
      </div>
      <SubjectSettings s={s} open={editing} onClose={() => setEditing(false)} />
      {exporting && <ExportPack s={s} onClose={() => setExporting(false)} />}
    </div>
  );
}

export function SubjectSettings({ s, open, onClose }: { s: Subject | null; open: boolean; onClose: () => void }) {
  const [d, setD] = useState<Partial<Subject>>({});
  const { toast, confirm } = useDialogs();
  const { navigate } = useNav();
  const cur = { ...(s ?? { name: '', color: '#6366f1', teacher: '', criteria_names: { A: 'Criterion A', B: 'Criterion B', C: 'Criterion C', D: 'Criterion D' }, target_grade: null, active_criteria: ['A', 'B', 'C', 'D'], boundaries: null }), ...d } as Subject;
  const set = (p: Partial<Subject>) => setD((x) => ({ ...x, ...p }));
  const close = () => (setD({}), onClose());
  const save = async () => {
    try {
      s ? await db.update('subjects', s.id, cur) : await db.create('subjects', cur);
      toast('Subject saved');
      close();
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  const remove = async () => {
    if (!s) return;
    const imp = await db.impact('subjects', s.id);
    if (await confirm({ title: `Delete ${s.name}?`, message: `${imp.assessments} assessment record(s) will be deleted. ${imp.assignments} assignment(s) and ${imp.notes} note(s) will be kept without a subject. Archiving hides the subject but keeps everything.`, danger: true, confirmLabel: 'Delete subject', typeToConfirm: s.name })) {
      await db.remove('subjects', s.id);
      close();
      navigate('dashboard');
    }
  };
  return (
    <Modal open={open} onClose={close} title={s ? `${s.name} settings` : 'New subject'} width={600}
      footer={
        <div className="flex w-full justify-between">
          <div className="flex gap-2">{s && <><Button variant="ghost" className="!text-danger" onClick={remove}>Delete</Button><Button variant="ghost" onClick={async () => (await db.update('subjects', s.id, { archived: !s.archived }), close())}>{s.archived ? 'Unarchive' : 'Archive'}</Button></>}</div>
          <div className="flex gap-2"><Button onClick={close}>Cancel</Button><Button variant="primary" onClick={save} disabled={!cur.name?.trim()}>Save</Button></div>
        </div>
      }>
      <div className="space-y-4">
        <div className="grid grid-cols-[1fr_120px] gap-3">
          <Field label="Name"><Input value={cur.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label="Colour"><input type="color" className="input !p-1" value={cur.color} onChange={(e) => set({ color: e.target.value })} aria-label="Subject colour" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Teacher"><Input value={cur.teacher} onChange={(e) => set({ teacher: e.target.value })} /></Field>
          <Field label="Target grade"><Select value={cur.target_grade ?? ''} onChange={(e) => set({ target_grade: e.target.value ? +e.target.value : null })}><option value="">None</option>{[7, 6, 5, 4, 3, 2, 1].map((g) => <option key={g}>{g}</option>)}</Select></Field>
        </div>
        <div>
          <span className="label">Criteria (names from your subject guide)</span>
          <div className="space-y-2">
            {CRITERIA.map((c) => (
              <div key={c} className="flex items-center gap-2">
                <Checkbox checked={cur.active_criteria.includes(c)} onChange={(v) => set({ active_criteria: v ? [...cur.active_criteria, c].sort() as any : cur.active_criteria.filter((x) => x !== c) })} />
                <span className="w-6 font-semibold text-[13px]">{c}</span>
                <Input className="!h-8" value={cur.criteria_names[c]} onChange={(e) => set({ criteria_names: { ...cur.criteria_names, [c]: e.target.value } })} />
              </div>
            ))}
          </div>
        </div>
        <div>
          <Checkbox checked={!!cur.boundaries} onChange={(v) => set({ boundaries: v ? [...STANDARD_BOUNDARIES] : null })} label="Use custom grade boundaries" />
          {cur.boundaries && (
            <div className="grid grid-cols-7 gap-2 mt-2">
              {cur.boundaries.map((b, i) => (
                <Field key={i} label={`Grade ${i + 1} from`}><Input type="number" min={0} max={32} value={b} onChange={(e) => set({ boundaries: cur.boundaries!.map((x, j) => (j === i ? +e.target.value : x)) })} /></Field>
              ))}
            </div>
          )}
          <div className="text-[12px] text-subtle mt-1">Standard MYP boundaries apply to four criteria. Check your school's current guide for subjects such as the Personal Project.</div>
        </div>
      </div>
    </Modal>
  );
}

function ExportPack({ s, onClose }: { s: Subject; onClose: () => void }) {
  const assignments = useTable('assignments');
  const assessments = useTable('assessments');
  const notes = useTable('notes').filter((n) => n.subject_id === s.id);
  const exams = useTable('exams');
  const { today } = useNow();
  const { toast } = useDialogs();
  const [o, setO] = useState<ExportOptions>({ requirements: true, criteria: true, grades: true, feedback: true, topics: true, notes: [], prompt: 'weaknesses' });
  const md = subjectMarkdown(s, { assignments, assessments, notes, exams }, o, today);
  const download = (text: string, name: string, type: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const html = () => `<!doctype html><meta charset="utf-8"><style>body{font:13px/1.55 -apple-system,Helvetica,Arial;max-width:720px;margin:24px auto;color:#111}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:3px 6px}h1{font-size:22px}h2{font-size:17px;margin-top:22px}</style>${DOMPurify.sanitize(marked.parse(md, { async: false }) as string)}`;
  return (
    <Modal open onClose={onClose} title={`Export ${s.name}`} description="A clean pack to upload to ChatGPT, Claude or a future StudyLab. Review it before sharing — it contains your grades." width={760}
      footer={<><Button onClick={() => navigator.clipboard.writeText(md).then(() => toast('Copied'))}>Copy Markdown</Button><Button onClick={() => download(md, `${s.name} study pack.md`, 'text/markdown')}>Download .md</Button>{api.platform === 'desktop' && <Button variant="primary" onClick={async () => { const f = await api.app.exportPdf(html(), `${s.name} study pack`); if (f) toast('PDF saved'); }}>Save PDF</Button>}</>}>
      <div className="grid sm:grid-cols-[220px_1fr] gap-4">
        <div className="space-y-2 text-[13px]">
          {([['requirements', 'Upcoming requirements'], ['criteria', 'Criterion descriptions'], ['grades', 'Grade history'], ['feedback', 'Teacher feedback'], ['topics', 'Exam topics']] as const).map(([k, l]) => <Checkbox key={k} checked={o[k]} onChange={(v) => setO({ ...o, [k]: v })} label={l} />)}
          {notes.length > 0 && <div className="pt-2"><div className="section-title mb-1">Notes</div>{notes.map((n) => <Checkbox key={n.id} checked={o.notes.includes(n.id)} onChange={(v) => setO({ ...o, notes: v ? [...o.notes, n.id] : o.notes.filter((x) => x !== n.id) })} label={n.title} />)}</div>}
          <div className="pt-2"><div className="section-title mb-1">Prompt</div><Select value={o.prompt ?? ''} onChange={(e) => setO({ ...o, prompt: (e.target.value || null) as any })}><option value="">None</option><option value="worksheet">Practice worksheet</option><option value="mock">Mock examination</option><option value="markscheme">Markscheme</option><option value="criteria">Success criteria (suggested)</option><option value="weaknesses">Explain my weaknesses</option><option value="guide">Revision guide</option><option value="performance">Analyse my performance</option></Select></div>
        </div>
        <pre className="text-[11.5px] bg-hover rounded-lg p-3 overflow-auto max-h-[55vh] whitespace-pre-wrap">{md}</pre>
      </div>
    </Modal>
  );
}
