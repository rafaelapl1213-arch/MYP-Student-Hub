import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ClipboardCheck, ListTodo, CheckSquare, GraduationCap, CalendarDays, Users, Timer, Bell, ChevronDown, AlertTriangle, RotateCcw } from 'lucide-react';
import { Button, Field, Input, Modal, Select, Textarea, cx, useDialogs, Checkbox } from './ui';
import { DateField } from './DateField';
import { AcademicPeriodSelect } from './PeriodSelect';
import { SubjectSelect, OffsetPicker } from './editors';
import { db } from '../lib/api';
import { useNow, useSettings, useSubjects, useTable, saveSettings, useSchedule , useDayEvents } from '../lib/store';
import { FORMATS, FORMAT_LABEL, CLASSIFICATIONS, CLASSIFICATION_LABEL, CRITERIA, EVENT_KINDS, EVENT_KIND_LABEL, MEETING_KINDS, EVENT_STATUSES, PROJECTS, PROJECT_LABEL, REMINDER_REPEATS, type Criterion } from '../../shared/schema';
import { collectItems, conflictsWith, CATEGORY_META } from '../../shared/records';
import { nextLessonForSubject, lessonsForDate, candidateSlots } from '../../shared/timetable';
import { convertLevels, SCHOOL_MYP_TABLE } from '../../shared/grading';
import { oneBelowBoundary, boundaryMessage } from '../../shared/verify';
import { addMinutesWall, timeToMinutes, wallMinutes } from '../../shared/dates';
import { format, parseISO } from 'date-fns';

export type QuickKind = 'catchup' | 'assessment' | 'assignment' | 'learning' | 'task' | 'grade' | 'event' | 'meeting' | 'study' | 'reminder';
/** Category first. Academic categories, then everyday ones; "learning" opens Assignment as a learning experience. */
const KINDS: { k: QuickKind; label: string; icon: any; color?: string }[] = [
  { k: 'assessment', label: 'Assessment', icon: ClipboardCheck, color: CATEGORY_META.assessment.color },
  { k: 'catchup', label: 'Catch-up assessment', icon: RotateCcw, color: CATEGORY_META.assessment.color },
  { k: 'assignment', label: 'Assignment', icon: ListTodo, color: CATEGORY_META.assignment.color },
  { k: 'task', label: 'Task', icon: CheckSquare, color: CATEGORY_META.task.color },
  { k: 'meeting', label: 'Meeting', icon: Users, color: CATEGORY_META.meeting.color },
  { k: 'event', label: 'Event', icon: CalendarDays, color: CATEGORY_META.event.color },
  { k: 'reminder', label: 'Reminder', icon: Bell, color: CATEGORY_META.reminder.color },
  { k: 'grade', label: 'Grade', icon: GraduationCap },
  { k: 'study', label: 'Study session', icon: Timer },
];

const Ctx = createContext<{ open: (k?: QuickKind, initial?: Record<string, any>) => void }>(null as any);
export const useQuickAdd = () => useContext(Ctx);

export function QuickAddProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ k: QuickKind; initial: Record<string, any> } | null>(null);
  const open = useCallback((k: QuickKind = 'assessment', initial: Record<string, any> = {}) => setState({ k, initial }), []);
  return (
    <Ctx.Provider value={{ open }}>
      {children}
      {state && <QuickAddModal kind={state.k} initial={state.initial} onClose={() => setState(null)} onKind={(k) => setState({ k, initial: state.initial })} />}
    </Ctx.Provider>
  );
}


function QuickAddModal({ kind, initial, onClose, onKind }: { kind: QuickKind; initial: Record<string, any>; onClose: () => void; onKind: (k: QuickKind) => void }) {
  return (
    <Modal open onClose={onClose} title="Quick add" width={640}>
      <div className="flex flex-wrap gap-1.5 mb-4" role="tablist" aria-label="What to add">
        {KINDS.map(({ k, label, icon: I, color }) => {
          const on = kind === k || (k === 'assignment' && kind === 'learning');
          return (
            <button key={k} role="tab" aria-selected={on} onClick={() => onKind(k)} className={cx('chip !h-8 !px-2.5 border', on ? 'bg-accent text-accent-ink border-accent' : 'border-line text-muted hover:bg-hover')}>
              <I size={13} style={!on && color ? { color } : undefined} /> {label}
            </button>
          );
        })}
      </div>
      {(kind === 'assessment' || kind === 'assignment' || kind === 'learning') && <TaskForm key={kind} kind={kind} initial={initial} onDone={onClose} />}
      {kind === 'catchup' && <CatchUpForm initial={initial} onDone={onClose} />}
      {kind === 'task' && <TodoForm initial={initial} onDone={onClose} />}
      {kind === 'grade' && <GradeForm initial={initial} onDone={onClose} />}
      {(kind === 'event' || kind === 'meeting') && <ScheduleForm key={kind} kind={kind} initial={initial} onDone={onClose} />}
      {kind === 'reminder' && <ReminderForm initial={initial} onDone={onClose} />}
      {kind === 'study' && <StudyQuickForm initial={initial} onDone={onClose} />}
    </Modal>
  );
}

function Advanced({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="text-[13px] font-medium text-muted flex items-center gap-1.5" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ChevronDown size={14} className={cx('transition-transform', open && 'rotate-180')} /> More details
      </button>
      {open && <div className="mt-3 space-y-3">{children}</div>}
    </div>
  );
}

function PeriodSelect({ value, onChange, date }: { value: string | null; onChange: (v: string | null) => void; date: string | null }) {
  return <AcademicPeriodSelect value={value} onChange={onChange} date={date} autoSuggest />;
}

/** "Next lesson" style date options from the timetable for the chosen subject. */
function useLessonOptions(subjectId: string | null) {
  const tts = useTable('timetables');
  const schedule = useSchedule();
  const events = useTable('events');
  const dayEvents = useDayEvents();
  const { wall } = useNow();
  return useMemo(() => {
    if (!subjectId) return [];
    const out: { label: string; date: string; time: string | null; hint?: string; slot: string; minutes: number | null }[] = [];
    let from = wall;
    for (let i = 0; i < 2; i++) {
      const n = nextLessonForSubject(tts, subjectId, from, dayEvents, 45, schedule);
      if (!n) break;
      out.push({ label: i === 0 ? `Next lesson (${format(parseISO(n.date), 'EEE d')}, ${n.lesson.rowLabel})` : `Lesson after (${format(parseISO(n.date), 'EEE d')})`, date: n.date, time: n.lesson.start, slot: n.lesson.slot, minutes: n.lesson.start && n.lesson.end ? timeToMinutes(n.lesson.end) - timeToMinutes(n.lesson.start) : null });
      from = `${n.date}T${n.lesson.end ?? '23:59'}`;
    }
    return out;
  }, [subjectId, tts, events, wall]);
}

export const CATCH_UP_STATUS_LABEL = { missed: 'Missed', rescheduled: 'Rescheduled', awaiting: 'Awaiting catch-up', completed_catch_up: 'Completed through catch-up' } as const;

/** A catch-up is its own assessment record (catch_up: true). Its classification is chosen
 *  independently and it can link to the original it replaces; any time is allowed (lunch, after school). */
function CatchUpForm({ initial, onDone }: { initial: Record<string, any>; onDone: () => void }) {
  const settings = useSettings();
  const { today } = useNow();
  const { toast } = useDialogs();
  const tasks = useTable('assignments');
  const [a, setA] = useState<Record<string, any>>(() => ({
    title: '', subject_id: settings.defaults.last_subject_id, classification: 'summative', format: 'test',
    due_date: today, start_time: null, end_time: null, duration_minutes: null, period_id: null, priority: 'high',
    estimated_minutes: 60, criteria: [], original_id: null, original_status: 'rescheduled', teacher: '', classroom: '', description: '', notes: '', ...initial,
  }));
  const set = (p: Record<string, any>) => setA((x) => ({ ...x, ...p }));
  const originals = tasks.filter((t) => t.item_type === 'assessment' && !t.catch_up && !t.archived && (!a.subject_id || t.subject_id === a.subject_id));
  const [error, setError] = useState('');
  const pickOriginal = (id: string | null) => {
    const o = tasks.find((t) => t.id === id);
    set({ original_id: id, ...(o ? { subject_id: o.subject_id, criteria: o.criteria ?? [], teacher: a.teacher || o.teacher || '', title: a.title || o.title } : {}) });
  };
  const save = async () => {
    try {
      if (!a.title.trim()) throw new Error('Add a title.');
      if (!a.subject_id) throw new Error('Choose a subject.');
      if (!a.due_date) throw new Error('Choose the date.');
      if (!a.start_time) throw new Error('Add the start time.');
      if (a.end_time && timeToMinutes(a.end_time) <= timeToMinutes(a.start_time)) throw new Error('The end time must be after the start time.');
      const duration = a.end_time ? timeToMinutes(a.end_time) - timeToMinutes(a.start_time) : a.duration_minutes;
      const { original_status, ...rest } = a;
      await db.create('assignments', { ...rest, title: a.title.trim(), item_type: 'assessment', catch_up: true, duration_minutes: duration ?? null, type: a.format === 'test' ? 'test' : 'other' } as any);
      if (a.original_id) await db.update('assignments', a.original_id, { catch_up_status: original_status } as any);
      await saveSettings({ defaults: { last_subject_id: a.subject_id ?? null } });
      toast('Catch-up assessment added');
      onDone();
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), save())}>
      <Field label="Title"><Input data-autofocus value={a.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Chemistry test — catch-up" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Subject"><SubjectSelect value={a.subject_id} onChange={(v) => set({ subject_id: v })} /></Field>
        <Field label="Classification" hint="Independent of being a catch-up.">
          <Select value={a.classification} onChange={(e) => set({ classification: e.target.value })}>
            {(['summative', 'formative'] as const).map((c) => <option key={c} value={c}>{CLASSIFICATION_LABEL[c]}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="Original assessment (optional)" hint="Link it so the result replaces the missed one instead of counting twice.">
        <Select value={a.original_id ?? ''} onChange={(e) => pickOriginal(e.target.value || null)} aria-label="Original assessment">
          <option value="">None</option>
          {originals.map((t) => <option key={t.id} value={t.id}>{t.title}{t.due_date ? ` — ${t.due_date}` : ''}</option>)}
        </Select>
      </Field>
      {a.original_id && (
        <Field label="Status of the original">
          <Select value={a.original_status} onChange={(e) => set({ original_status: e.target.value })}>
            {Object.entries(CATCH_UP_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Field>
      )}
      <DateField label="Date" value={a.due_date} onChange={(d) => set({ due_date: d })} time={a.start_time} onTime={(t) => set({ start_time: t })} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="End time (optional)"><Input type="time" aria-label="End time" value={a.end_time ?? ''} onChange={(e) => set({ end_time: e.target.value || null })} /></Field>
        <Field label="Or duration (min)"><Input type="number" min={0} disabled={!!a.end_time} value={a.end_time && a.start_time ? Math.max(0, timeToMinutes(a.end_time) - timeToMinutes(a.start_time)) : a.duration_minutes ?? ''} onChange={(e) => set({ duration_minutes: e.target.value ? +e.target.value : null })} /></Field>
      </div>
      <Field label="Criteria assessed">
        <div className="flex gap-3">{CRITERIA.map((c) => <Checkbox key={c} checked={a.criteria.includes(c)} onChange={(v) => set({ criteria: v ? [...a.criteria, c].sort() : a.criteria.filter((x: string) => x !== c) })} label={`Criterion ${c}`} />)}</div>
      </Field>
      <Advanced>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Teacher"><Input value={a.teacher ?? ''} onChange={(e) => set({ teacher: e.target.value })} /></Field>
          <Field label="Classroom / location"><Input value={a.classroom ?? ''} onChange={(e) => set({ classroom: e.target.value })} /></Field>
        </div>
        <Field label="Instructions"><Textarea rows={2} value={a.description ?? ''} onChange={(e) => set({ description: e.target.value })} /></Field>
        <Field label="Notes"><Textarea rows={2} value={a.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} /></Field>
        <Field label="Reminders"><OffsetPicker value={a.reminder_offsets ?? null} onChange={(v) => set({ reminder_offsets: v })} defaults={settings.notifications.assessment} /></Field>
      </Advanced>
      {error && <div className="text-[13px] text-danger bg-danger/10 rounded-lg px-3 py-2">{error}</div>}
      <div className="flex justify-end gap-2"><Button type="button" onClick={onDone}>Cancel</Button><Button type="submit" variant="primary">Add catch-up</Button></div>
    </form>
  );
}

function TaskForm({ kind, initial, onDone }: { kind: 'assessment' | 'assignment' | 'learning'; initial: Record<string, any>; onDone: () => void }) {
  const settings = useSettings();
  const { today } = useNow();
  const { toast } = useDialogs();
  const tts = useTable('timetables');
  const schedule = useSchedule();
  const events = useTable('events');
  const dayEvents = useDayEvents();
  const [a, setA] = useState<Record<string, any>>(() => ({
    title: '',
    subject_id: settings.defaults.last_subject_id,
    classification: kind === 'assessment' ? (settings.defaults.last_classification === 'formative' ? 'formative' : 'summative') : kind === 'learning' ? 'learning' : 'formative',
    format: kind === 'assessment' ? 'test' : kind === 'learning' ? 'worksheet' : 'assignment',
    due_date: today,
    due_time: kind === 'assessment' ? null : settings.defaults.deadline_time,
    period_id: null,
    priority: 'medium',
    estimated_minutes: kind === 'assessment' ? 120 : 45,
    criteria: [],
    ...initial,
  }));
  const set = (p: Record<string, any>) => setA((x) => ({ ...x, ...p }));
  const lessons = useLessonOptions(a.subject_id);
  const dayLessons = a.due_date ? candidateSlots(lessonsForDate(tts, a.due_date, dayEvents, schedule), a.subject_id) : [];
  const [error, setError] = useState('');
  const save = async () => {
    try {
      if (!a.title.trim()) throw new Error('Add a title.');
      const row = await db.create('assignments', { ...a, item_type: kind === 'assessment' ? 'assessment' : 'assignment', title: a.title.trim(), type: a.format === 'test' ? 'test' : a.format === 'project' ? 'project' : a.format === 'essay' ? 'essay' : a.format === 'presentation' ? 'presentation' : a.format === 'lab_report' ? 'lab' : a.format === 'homework' || a.format === 'worksheet' ? 'homework' : 'other' } as any);
      await saveSettings({ defaults: { last_subject_id: a.subject_id ?? null, last_classification: a.classification } });
      toast(`${CLASSIFICATION_LABEL[a.classification as 'summative']} added`);
      onDone();
      return row;
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), save())}>
      <Field label="Title">
        <Input data-autofocus value={a.title} onChange={(e) => set({ title: e.target.value })} placeholder={kind === 'assessment' ? 'e.g. Physics test — Criterion A & B' : kind === 'learning' ? 'e.g. Stoichiometry practice worksheet' : 'e.g. History source analysis'} />
      </Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Subject"><SubjectSelect value={a.subject_id} onChange={(v) => set({ subject_id: v })} /></Field>
        <Field label="Classification">
          <Select value={a.classification} onChange={(e) => set({ classification: e.target.value })}>
            {CLASSIFICATIONS.filter((c) => c !== 'unclassified').map((c) => <option key={c} value={c}>{CLASSIFICATION_LABEL[c]}</option>)}
          </Select>
        </Field>
        <Field label="Format">
          <Select value={a.format ?? ''} onChange={(e) => set({ format: e.target.value || null })}>
            {FORMATS.map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
          </Select>
        </Field>
      </div>
      <DateField
        label={kind === 'assessment' ? 'Date' : 'Due'}
        value={a.due_date}
        onChange={(d) => set({ due_date: d, timetable_slot: null })}
        time={kind === 'assessment' ? a.start_time : a.due_time}
        onTime={(t) => set(kind === 'assessment' ? { start_time: t, timetable_slot: null } : { due_time: t })}
        allowNone={kind !== 'assessment'}
        extra={lessons.map((l) => ({ label: l.label, date: l.date, time: l.time, hint: 'From your timetable' }))}
      />
      {kind === 'assessment' && dayLessons.length > 0 && (
        <Field label="Timetable period" hint={dayLessons.length > 1 ? 'This subject has more than one lesson that day — choose the right one so the period is highlighted.' : 'Fills the lesson start time and duration; you can still change the time.'}>
          <div className="flex flex-wrap gap-1.5">
            {dayLessons.map((l) => (
              <button key={l.slot} type="button" onClick={() => set({ timetable_slot: l.slot, start_time: l.start, duration_minutes: l.start && l.end ? timeToMinutes(l.end) - timeToMinutes(l.start) : null })} className={cx('chip border !h-7', a.timetable_slot === l.slot ? 'bg-accent-soft text-accent border-accent/30' : 'border-line text-muted hover:bg-hover')}>
                {l.rowLabel} · {l.start}–{l.end}
              </button>
            ))}
          </div>
        </Field>
      )}
      <PeriodSelect value={a.period_id} onChange={(v) => set({ period_id: v })} date={a.due_date} />
      <Advanced>
        <Field label="Criteria assessed">
          <div className="flex gap-3">{CRITERIA.map((c) => <Checkbox key={c} checked={a.criteria.includes(c)} onChange={(v) => set({ criteria: v ? [...a.criteria, c].sort() : a.criteria.filter((x: string) => x !== c) })} label={`Criterion ${c}`} />)}</div>
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Priority"><Select value={a.priority} onChange={(e) => set({ priority: e.target.value })}>{['low', 'medium', 'high', 'urgent'].map((p) => <option key={p}>{p}</option>)}</Select></Field>
          <Field label="Preparation (min)"><Input type="number" min={0} step={15} value={a.estimated_minutes} onChange={(e) => set({ estimated_minutes: Math.max(0, +e.target.value || 0) })} /></Field>
          {kind === 'assessment' && <Field label="Duration (min)"><Input type="number" min={0} value={a.duration_minutes ?? ''} onChange={(e) => set({ duration_minutes: e.target.value ? +e.target.value : null })} /></Field>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Teacher"><Input value={a.teacher ?? ''} onChange={(e) => set({ teacher: e.target.value })} /></Field>
          <Field label="Classroom"><Input value={a.classroom ?? ''} onChange={(e) => set({ classroom: e.target.value })} /></Field>
        </div>
        <Field label="Instructions / notes"><Textarea rows={3} value={a.description ?? ''} onChange={(e) => set({ description: e.target.value })} /></Field>
        <Field label="Reminders"><OffsetPicker value={a.reminder_offsets ?? null} onChange={(v) => set({ reminder_offsets: v })} defaults={settings.notifications.assessment} /></Field>
      </Advanced>
      {error && <div className="text-[13px] text-danger bg-danger/10 rounded-lg px-3 py-2">{error}</div>}
      <div className="flex justify-end gap-2"><Button type="button" onClick={onDone}>Cancel</Button><Button type="submit" variant="primary">Add</Button></div>
    </form>
  );
}

export function GradeForm({ initial, onDone }: { initial: Record<string, any>; onDone: () => void }) {
  const settings = useSettings();
  const { today } = useNow();
  const { toast } = useDialogs();
  const { get } = useSubjects();
  const tasks = useTable('assignments');
  const table = settings.grading.myp_table ?? SCHOOL_MYP_TABLE;
  const [g, setG] = useState<Record<string, any>>(() => ({ subject_id: settings.defaults.last_subject_id, title: '', date: today, classification: 'summative', period_id: null, assignment_id: null, levels: { A: null, B: null, C: null, D: null }, feedback: '', supporting_evidence: false, ...initial }));
  const set = (p: Record<string, any>) => setG((x) => ({ ...x, ...p }));
  const subj = get(g.subject_id);
  const conv = convertLevels(g.levels, table);
  const linkable = tasks.filter((t) => t.item_type !== 'task' && !t.converted_to && t.subject_id === g.subject_id && (t.classification === 'summative' || t.classification === 'formative' || t.classification === 'unclassified') && !t.archived);
  const [error, setError] = useState('');
  const save = async () => {
    try {
      if (!g.subject_id) throw new Error('Choose a subject.');
      let title = g.title.trim();
      let assignment_id = g.assignment_id;
      if (!assignment_id && !title) throw new Error('Choose the assessment or type its name.');
      if (assignment_id) {
        const t = tasks.find((x) => x.id === assignment_id)!;
        title = title || t.title;
        await db.update('assignments', assignment_id, { status: 'graded', classification: g.classification });
        if (t.catch_up && t.original_id && tasks.some((x) => x.id === t.original_id)) await db.update('assignments', t.original_id, { catch_up_status: 'completed_catch_up' } as any);
      } else {
        // Create the assessment at the same time, so the grade has something to belong to.
        const t = await db.create('assignments', { title, item_type: 'assessment', subject_id: g.subject_id, classification: g.classification, format: 'test', type: 'test', due_date: g.date, status: 'graded', period_id: g.period_id, criteria: CRITERIA.filter((c) => g.levels[c] !== null) });
        assignment_id = t.id;
      }
      await db.create('assessments', { subject_id: g.subject_id, title, date: g.date, source: 'assessment', classification: g.classification, period_id: g.period_id, assignment_id, levels: g.levels, feedback: g.feedback, supporting_evidence: g.supporting_evidence });
      await saveSettings({ defaults: { last_subject_id: g.subject_id } });
      toast(conv.status === 'ok' ? `Grade saved: MYP ${conv.myp}` : 'Grade saved');
      onDone();
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), save())}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Subject"><SubjectSelect allowNone={false} value={g.subject_id} onChange={(v) => set({ subject_id: v, assignment_id: null })} /></Field>
        <Field label="Assessment">
          <Select value={g.assignment_id ?? ''} onChange={(e) => { const t = tasks.find((x) => x.id === e.target.value); set({ assignment_id: e.target.value || null, title: t?.title ?? g.title, date: t?.due_date ?? g.date, period_id: t?.period_id ?? g.period_id, classification: t && t.classification !== 'unclassified' && t.classification !== 'learning' ? t.classification : g.classification }); }}>
            <option value="">New assessment…</option>
            {linkable.map((t) => <option key={t.id} value={t.id}>{t.title}{t.due_date ? ` (${t.due_date})` : ''}</option>)}
          </Select>
        </Field>
      </div>
      {!g.assignment_id && <Field label="Assessment name"><Input data-autofocus value={g.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Unit 3 test" /></Field>}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Classification">
          <Select value={g.classification} onChange={(e) => set({ classification: e.target.value })}>
            <option value="summative">Summative (counts)</option>
            <option value="formative">Formative (feedback — not counted)</option>
          </Select>
        </Field>
        <PeriodSelect value={g.period_id} onChange={(v) => set({ period_id: v })} date={g.date} />
      </div>
      <div>
        <span className="label">Achievement levels — leave a criterion empty if it was not assessed (0 is a real level)</span>
        <div className="grid grid-cols-4 gap-2">
          {CRITERIA.map((c: Criterion) => (
            <label key={c} className={cx('rounded-xl border p-2.5', g.levels[c] !== null ? 'border-accent/40 bg-accent-soft/30' : 'border-line')}>
              <div className="text-[12px] font-semibold">Criterion {c}</div>
              <div className="text-[11px] text-subtle truncate mb-1.5">{subj?.criteria_names[c] ?? ''}</div>
              <select className="input !h-9 text-[15px] font-semibold tabular" value={g.levels[c] ?? ''} onChange={(e) => set({ levels: { ...g.levels, [c]: e.target.value === '' ? null : +e.target.value } })} aria-label={`Criterion ${c} level`}>
                <option value="">—</option>
                {[8, 7, 6, 5, 4, 3, 2, 1, 0].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          ))}
        </div>
      </div>
      <div className={cx('rounded-xl px-4 py-3 border', conv.status === 'ok' ? 'border-ok/30 bg-ok/5' : 'border-line bg-elev')} aria-live="polite">
        {conv.status === 'ok' ? (
          <div className="flex items-center gap-6 text-[13px]">
            <div><div className="text-subtle text-[11px]">Total</div><div className="font-semibold tabular">{conv.total}/{conv.max}</div></div>
            <div><div className="text-subtle text-[11px]">MYP</div><div className="text-[22px] font-semibold leading-none">{conv.myp}</div></div>
            <div><div className="text-subtle text-[11px]">MINED</div><div className="font-semibold tabular">{conv.mined!.toFixed(1)}</div></div>
            <div><div className="text-subtle text-[11px]">USA</div><div className="font-semibold">{conv.usa}</div></div>
            <div><div className="text-subtle text-[11px]">GPA</div><div className="font-semibold tabular">{conv.gpa!.toFixed(1)}</div></div>
            <div className="text-[11.5px] text-muted ml-auto">School table, {conv.assessed.length}-criteria column</div>
          </div>
        ) : null}
        {conv.status === 'ok' && oneBelowBoundary(conv, table) ? (
          <div className="mt-2 flex gap-1.5 text-[12px] text-amber-700 dark:text-amber-300"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden />One point below next grade boundary: {boundaryMessage(oneBelowBoundary(conv, table)!)}</div>
        ) : null}
        {conv.status !== 'ok' && <div className={cx('text-[13px]', conv.status === 'zero_undefined' ? 'text-warn' : 'text-muted')}>{conv.message}</div>}
      </div>
      <Advanced>
        <DateField label="Date" value={g.date} onChange={(d) => set({ date: d ?? today })} showTime={false} />
        <Field label="Teacher feedback"><Textarea rows={3} value={g.feedback} onChange={(e) => set({ feedback: e.target.value })} /></Field>
        {g.classification === 'formative' && <Checkbox checked={g.supporting_evidence} onChange={(v) => set({ supporting_evidence: v })} label="Mark as supporting evidence (only used if you enable that school rule in Grade settings)" />}
      </Advanced>
      {error && <div className="text-[13px] text-danger bg-danger/10 rounded-lg px-3 py-2">{error}</div>}
      <div className="flex justify-end gap-2"><Button type="button" onClick={onDone}>Cancel</Button><Button type="submit" variant="primary">Save grade</Button></div>
    </form>
  );
}

function ProjectSelect({ value, onChange }: { value: string | null; onChange: (v: any) => void }) {
  return (
    <Field label="Related project (optional)">
      <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">None</option>
        {PROJECTS.map((p) => <option key={p} value={p}>{PROJECT_LABEL[p]}</option>)}
      </Select>
    </Field>
  );
}

const ErrorBox = ({ error }: { error: string }) => (error ? <div className="text-[13px] text-danger bg-danger/10 rounded-lg px-3 py-2">{error}</div> : null);

/** A general to-do: no subject, classification, criteria or grade needed. Never part of any grade. */
function TodoForm({ initial, onDone }: { initial: Record<string, any>; onDone: () => void }) {
  const settings = useSettings();
  const { toast } = useDialogs();
  const [t, setT] = useState<Record<string, any>>(() => ({ title: '', due_date: null, due_time: null, subject_id: null, project: null, priority: 'medium', description: '', reminder_offsets: null, ...initial }));
  const set = (p: Record<string, any>) => setT((x) => ({ ...x, ...p }));
  const [error, setError] = useState('');
  const save = async () => {
    try {
      if (!t.title.trim()) throw new Error('Add a title.');
      await db.create('assignments', { ...t, title: t.title.trim(), item_type: 'task', type: 'other', format: null, classification: 'unclassified', estimated_minutes: 0 } as any);
      toast('Task added');
      onDone();
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), save())}>
      <Field label="Task"><Input data-autofocus value={t.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Print chemistry notes" /></Field>
      <DateField label="When (optional)" value={t.due_date} onChange={(d) => set({ due_date: d })} time={t.due_time} onTime={(x) => set({ due_time: x })} allowNone />
      <Advanced>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Subject (optional)"><SubjectSelect value={t.subject_id} onChange={(v) => set({ subject_id: v })} /></Field>
          <ProjectSelect value={t.project} onChange={(v) => set({ project: v })} />
        </div>
        <Field label="Priority"><Select value={t.priority} onChange={(e) => set({ priority: e.target.value })}>{['low', 'medium', 'high', 'urgent'].map((p) => <option key={p}>{p}</option>)}</Select></Field>
        <Field label="Notes"><Textarea rows={2} value={t.description} onChange={(e) => set({ description: e.target.value })} /></Field>
        {t.due_date && <Field label="Reminders"><OffsetPicker value={t.reminder_offsets} onChange={(v) => set({ reminder_offsets: v })} defaults={settings.notifications.task ?? [1440]} /></Field>}
      </Advanced>
      <ErrorBox error={error} />
      <div className="flex justify-end gap-2"><Button type="button" onClick={onDone}>Cancel</Button><Button type="submit" variant="primary">Add task</Button></div>
    </form>
  );
}

const plusMin = (t: string, m: number) => addMinutesWall(`2000-01-01T${t}`, m).slice(11, 16);

/**
 * Meetings and events: any title, any date and any time — before school, in a lesson, at break or lunch, after
 * school, at weekends or in holidays. Timetable periods are only a shortcut to fill the times; nothing academic is
 * required, and linking a subject or project never makes it an assessment.
 */
function ScheduleForm({ kind, initial, onDone }: { kind: 'event' | 'meeting'; initial: Record<string, any>; onDone: () => void }) {
  const settings = useSettings();
  const { today, wall } = useNow();
  const { toast } = useDialogs();
  const tts = useTable('timetables');
  const schedule = useSchedule();
  const events = useTable('events');
  const dayEvents = useDayEvents();
  const assignments = useTable('assignments');
  const reminders = useTable('reminders');
  const meeting = kind === 'meeting';
  const nextHour = `${String(Math.min(23, +wall.slice(11, 13) + 1)).padStart(2, '0')}:00`;
  const [e, setE] = useState<Record<string, any>>(() => {
    const start = initial.time ?? nextHour;
    return { title: '', date: today, time: start, end: initial.end ?? plusMin(start, meeting ? 30 : 60), all_day: false, kind: meeting ? 'meeting' : 'school', notes: '', agenda: '', participants: '', location: '', meeting_link: '', subject_id: null, project: null, status: 'scheduled', recurrence: 'none', reminder_offsets: null, ...initial };
  });
  const set = (p: Record<string, any>) => setE((x) => ({ ...x, ...p }));
  const [error, setError] = useState('');
  const periods = e.date ? lessonsForDate(tts, e.date, dayEvents, schedule).filter((l) => l.start && l.end) : [];
  const conflicts = !e.all_day && e.date && e.time ? conflictsWith(collectItems({ assignments, events, reminders }, e.date, e.date), e.date, e.time, e.end) : [];
  const save = async () => {
    try {
      if (!e.title.trim()) throw new Error('Add a title.');
      if (!e.date) throw new Error('Choose a date.');
      if (!e.all_day && !e.time) throw new Error('Choose a start time.');
      if (!e.all_day && e.end && e.end <= e.time) throw new Error('The end time must be after the start time.');
      const start = `${e.date}T${e.all_day ? '00:00' : e.time}`;
      const end = e.all_day ? `${e.date}T23:59` : `${e.date}T${e.end || plusMin(e.time, 60)}`;
      await db.create('events', { title: e.title.trim(), kind: e.kind, start, end, all_day: e.all_day, location: e.location, participants: e.participants, agenda: e.agenda, meeting_link: e.meeting_link.trim(), subject_id: e.subject_id, project: e.project, status: e.status, notes: e.notes, recurrence: e.recurrence, reminder_offsets: e.reminder_offsets } as any);
      toast(meeting ? 'Meeting scheduled' : 'Event added');
      onDone();
    } catch (err: any) {
      setError(err.message);
    }
  };
  const kinds = meeting ? MEETING_KINDS : EVENT_KINDS.filter((k) => !['class', 'test', 'deadline', ...MEETING_KINDS].includes(k as any));
  return (
    <form className="space-y-4" onSubmit={(ev) => (ev.preventDefault(), save())}>
      <Field label={meeting ? 'Meeting title' : 'Title'}><Input data-autofocus value={e.title} onChange={(x) => set({ title: x.target.value })} placeholder={meeting ? 'Anything — e.g. Student council, Ms Rivera about my essay, study group' : 'e.g. Science fair'} /></Field>
      <DateField label="Date" value={e.date} onChange={(d) => set({ date: d ?? today })} showTime={false} />
      {!e.all_day && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start"><Input type="time" value={e.time ?? ''} onChange={(x) => set({ time: x.target.value, end: e.end && e.time && x.target.value ? plusMin(x.target.value, Math.max(5, timeToMinutes(e.end) - timeToMinutes(e.time))) : e.end })} aria-label="Start time" /></Field>
          <Field label="End (optional)"><Input type="time" value={e.end ?? ''} onChange={(x) => set({ end: x.target.value || null })} aria-label="End time" /></Field>
        </div>
      )}
      {!e.all_day && e.time && (
        <div className="flex flex-wrap gap-1.5 -mt-2" aria-label="Duration">
          {[15, 30, 45, 60, 90].map((m) => <button key={m} type="button" className={cx('chip border !h-7', e.end === plusMin(e.time, m) ? 'bg-accent-soft text-accent border-accent/30' : 'border-line text-muted hover:bg-hover')} onClick={() => set({ end: plusMin(e.time, m) })}>{m} min</button>)}
        </div>
      )}
      {!e.all_day && periods.length > 0 && (
        <Field label="Use a period's times (optional)" hint="Fills the times; you can still change them. Before or after school is fine too.">
          <div className="flex flex-wrap gap-1.5">
            {periods.map((l) => <button key={l.slot} type="button" onClick={() => set({ time: l.start, end: l.end })} className={cx('chip border !h-7', e.time === l.start && e.end === l.end ? 'bg-accent-soft text-accent border-accent/30' : 'border-line text-muted hover:bg-hover')}>{l.label || l.rowLabel} · {l.start}–{l.end}</button>)}
          </div>
        </Field>
      )}
      {!meeting && <Checkbox checked={e.all_day} onChange={(v) => set({ all_day: v })} label="All day" />}
      {conflicts.length > 0 && (
        <div className="flex gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12.5px]" role="status">
          <AlertTriangle size={14} className="text-warn mt-0.5 shrink-0" aria-hidden />
          <div>Overlaps with {conflicts.map((c) => `${c.title} (${c.time}${c.endTime ? '–' + c.endTime : ''})`).join(', ')}. You can still save it.</div>
        </div>
      )}
      <Advanced>
        <Field label={meeting ? 'What is it about? (optional)' : 'Description (optional)'}><Textarea rows={2} value={e.notes} onChange={(x) => set({ notes: x.target.value })} /></Field>
        {meeting && <Field label="Agenda (optional)"><Textarea rows={2} value={e.agenda} onChange={(x) => set({ agenda: x.target.value })} /></Field>}
        {meeting && <Field label="With (optional)"><Input value={e.participants} onChange={(x) => set({ participants: x.target.value })} placeholder="e.g. Ms Rivera, group members" /></Field>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Location (optional)"><Input value={e.location} onChange={(x) => set({ location: x.target.value })} /></Field>
          {meeting ? <Field label="Online link (optional)"><Input value={e.meeting_link} onChange={(x) => set({ meeting_link: x.target.value })} placeholder="https://…" /></Field> : <Field label="Type"><Select value={e.kind} onChange={(x) => set({ kind: x.target.value })}>{kinds.map((k) => <option key={k} value={k}>{EVENT_KIND_LABEL[k]}</option>)}</Select></Field>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Subject (optional)"><SubjectSelect value={e.subject_id} onChange={(v) => set({ subject_id: v })} /></Field>
          <ProjectSelect value={e.project} onChange={(v) => set({ project: v })} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          {meeting && <Field label="Kind (optional)"><Select value={e.kind} onChange={(x) => set({ kind: x.target.value })}>{kinds.map((k) => <option key={k} value={k}>{EVENT_KIND_LABEL[k]}</option>)}</Select></Field>}
          <Field label="Status"><Select value={e.status} onChange={(x) => set({ status: x.target.value })}>{EVENT_STATUSES.map((k) => <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>)}</Select></Field>
          <Field label="Repeats"><Select value={e.recurrence} onChange={(x) => set({ recurrence: x.target.value })}><option value="none">Does not repeat</option><option value="daily">Every day</option><option value="weekly">Every week</option></Select></Field>
        </div>
        {!e.all_day && <Field label="Reminders"><OffsetPicker value={e.reminder_offsets} onChange={(v) => set({ reminder_offsets: v })} defaults={meeting ? settings.notifications.meeting ?? [60, 30, 10] : settings.notifications.event} /></Field>}
      </Advanced>
      <ErrorBox error={error} />
      <div className="flex justify-end gap-2"><Button type="button" onClick={onDone}>Cancel</Button><Button type="submit" variant="primary">{meeting ? 'Schedule meeting' : 'Add event'}</Button></div>
    </form>
  );
}

function ReminderForm({ initial, onDone }: { initial: Record<string, any>; onDone: () => void }) {
  const { today, wall } = useNow();
  const { toast } = useDialogs();
  const [r, setR] = useState<Record<string, any>>(() => ({ title: '', date: today, time: initial.time ?? `${String(Math.min(23, +wall.slice(11, 13) + 1)).padStart(2, '0')}:00`, repeat: 'none', repeat_until: null, notes: '', subject_id: null, project: null, ...initial }));
  const set = (p: Record<string, any>) => setR((x) => ({ ...x, ...p }));
  const [error, setError] = useState('');
  const save = async () => {
    try {
      if (!r.title.trim()) throw new Error('What should you be reminded of?');
      if (!r.date || !r.time) throw new Error('Choose a date and time.');
      await db.create('reminders', { title: r.title.trim(), at: `${r.date}T${r.time}`, repeat: r.repeat, repeat_until: r.repeat === 'none' ? null : r.repeat_until, notes: r.notes, subject_id: r.subject_id, project: r.project } as any);
      toast('Reminder set');
      onDone();
    } catch (err: any) {
      setError(err.message);
    }
  };
  return (
    <form className="space-y-4" onSubmit={(ev) => (ev.preventDefault(), save())}>
      <Field label="Remind me to…"><Input data-autofocus value={r.title} onChange={(x) => set({ title: x.target.value })} placeholder="e.g. Bring calculator" /></Field>
      <DateField label="When" value={r.date} onChange={(d) => set({ date: d ?? today })} time={r.time} onTime={(t) => set({ time: t })} />
      <div className="flex flex-wrap gap-1.5 -mt-2">
        {[['07:00', 'Morning 07:00'], ['12:00', 'Lunch 12:00'], ['15:30', 'After school 15:30'], ['20:00', 'Evening 20:00']].map(([t, l]) => <button key={t} type="button" className={cx('chip border !h-7', r.time === t ? 'bg-accent-soft text-accent border-accent/30' : 'border-line text-muted hover:bg-hover')} onClick={() => set({ time: t })}>{l}</button>)}
      </div>
      <Advanced>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Repeats"><Select value={r.repeat} onChange={(x) => set({ repeat: x.target.value })}>{REMINDER_REPEATS.map((k) => <option key={k} value={k}>{{ none: 'Does not repeat', daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week', monthly: 'Every month' }[k]}</option>)}</Select></Field>
          {r.repeat !== 'none' && <Field label="Until (optional)"><Input type="date" value={r.repeat_until ?? ''} onChange={(x) => set({ repeat_until: x.target.value || null })} /></Field>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Subject (optional)"><SubjectSelect value={r.subject_id} onChange={(v) => set({ subject_id: v })} /></Field>
          <ProjectSelect value={r.project} onChange={(v) => set({ project: v })} />
        </div>
        <Field label="Notes"><Textarea rows={2} value={r.notes} onChange={(x) => set({ notes: x.target.value })} /></Field>
      </Advanced>
      <ErrorBox error={error} />
      <div className="flex justify-end gap-2"><Button type="button" onClick={onDone}>Cancel</Button><Button type="submit" variant="primary">Set reminder</Button></div>
    </form>
  );
}

function StudyQuickForm({ initial, onDone }: { initial: Record<string, any>; onDone: () => void }) {
  const { today, wall } = useNow();
  const { toast } = useDialogs();
  const [s, setS] = useState<Record<string, any>>(() => ({ title: '', subject_id: null, date: today, time: `${String(Math.min(23, +wall.slice(11, 13) + 1)).padStart(2, '0')}:00`, duration: 45, ...initial }));
  const set = (p: Record<string, any>) => setS((x) => ({ ...x, ...p }));
  const save = async () => {
    const start = `${s.date}T${s.time ?? '16:00'}`;
    await db.create('study_sessions', { title: s.title.trim() || 'Study session', subject_id: s.subject_id, start, end: addMinutesWall(start, s.duration) });
    toast('Study session planned');
    onDone();
  };
  return (
    <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), save())}>
      <Field label="What will you study?"><Input data-autofocus value={s.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Revise organic chemistry" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Subject"><SubjectSelect value={s.subject_id} onChange={(v) => set({ subject_id: v })} /></Field>
        <Field label="Duration (min)"><Input type="number" min={5} step={5} value={s.duration} onChange={(e) => set({ duration: Math.max(5, +e.target.value || 5) })} /></Field>
      </div>
      <DateField label="When" value={s.date} onChange={(d) => set({ date: d ?? today })} time={s.time} onTime={(t) => set({ time: t })} />
      <div className="flex justify-end gap-2"><Button type="button" onClick={onDone}>Cancel</Button><Button type="submit" variant="primary">Plan session</Button></div>
    </form>
  );
}
export { wallMinutes };
