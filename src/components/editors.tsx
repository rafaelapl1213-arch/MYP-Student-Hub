import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Trash2, Plus, Bell } from 'lucide-react';
import { Button, Field, Input, Modal, Select, Textarea, useDialogs, Checkbox, cx, Segmented } from './ui';
import { db } from '../lib/api';
import { useSubjects, useNow, useTable, useSettings } from '../lib/store';
import { ASSIGNMENT_TYPES, PRIORITIES, ALL_STATUSES as STATUSES, STATUS_LABEL, CLASSIFICATIONS, CLASSIFICATION_LABEL, FORMATS, FORMAT_LABEL, CRITERIA, EVENT_KINDS, type Assignment, type CalEvent, type StudySession, type Assessment, type Exam } from '../../shared/schema';
import { PRESET_OFFSETS, offsetLabel } from '../../shared/reminders';
import { addMinutesWall, uid, wallMinutes } from '../../shared/dates';
import { gradeFromTotal, activeCriteria, boundariesFor } from '../../shared/grades';
import { cap } from '../lib/format';

export function SubjectSelect({ value, onChange, allowNone = true, className }: { value: string | null; onChange: (v: string | null) => void; allowNone?: boolean; className?: string }) {
  const { active } = useSubjects();
  return (
    <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} className={className} aria-label="Subject">
      {allowNone && <option value="">No subject</option>}
      {!allowNone && !value && <option value="">Choose a subject…</option>}
      {active.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </Select>
  );
}

export function OffsetPicker({ value, onChange, defaults }: { value: number[] | null; onChange: (v: number[] | null) => void; defaults: number[] }) {
  const cur = value ?? defaults;
  const [custom, setCustom] = useState('');
  const toggle = (v: number) => onChange(cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v].sort((a, b) => b - a));
  const opts = [...new Set([...PRESET_OFFSETS.map((p) => p.value), ...cur])].sort((a, b) => b - a);
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {opts.map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => toggle(v)}
            className={cx('chip border transition-colors', cur.includes(v) ? 'bg-accent-soft text-accent border-accent/30' : 'border-line text-muted hover:bg-hover')}
          >
            {offsetLabel(v)}
          </button>
        ))}
        <span className="inline-flex items-center gap-1">
          <input className="input !h-6 !w-16 !px-1.5 text-[12px]" placeholder="min" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, ''))} aria-label="Custom minutes before" />
          <button
            type="button"
            className="chip border border-line text-muted hover:bg-hover"
            onClick={() => {
              const n = parseInt(custom, 10);
              if (n > 0 && n <= 86400) (onChange([...new Set([...cur, n])].sort((a, b) => b - a)), setCustom(''));
            }}
          >
            + custom
          </button>
        </span>
      </div>
      <div className="text-[12px] text-subtle mt-1.5">
        {value === null ? 'Using your default reminder times from Settings.' : <button type="button" className="underline" onClick={() => onChange(null)}>Reset to defaults</button>}
      </div>
    </div>
  );
}

/* ---------------- Assignment ---------------- */
export function AssignmentForm({ initial, onSaved, onCancel }: { initial: Partial<Assignment>; onSaved: (a: Assignment) => void; onCancel: () => void }) {
  const { today } = useNow();
  const [a, setA] = useState<Partial<Assignment>>({ type: 'homework', priority: 'medium', status: 'todo', estimated_minutes: 60, due_date: today, subtasks: [], criteria: [], ...initial });
  const [error, setError] = useState('');
  const [sub, setSub] = useState('');
  const { toast } = useDialogs();
  const set = (p: Partial<Assignment>) => setA((x) => ({ ...x, ...p }));
  const save = async () => {
    try {
      setError('');
      const row = a.id ? await db.update('assignments', a.id, a) : await db.create('assignments', a);
      toast(a.id ? 'Assignment updated' : 'Assignment created');
      onSaved(row);
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="space-y-4"
    >
      <Field label="Title">
        <Input data-autofocus value={a.title ?? ''} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Chemistry lab report: rates of reaction" required maxLength={200} />
      </Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Subject">
          <SubjectSelect value={a.subject_id ?? null} onChange={(v) => set({ subject_id: v })} />
        </Field>
        <Field label="Type">
          <Select value={a.type} onChange={(e) => set({ type: e.target.value as any })}>
            {ASSIGNMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {cap(t)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Priority">
          <Select value={a.priority} onChange={(e) => set({ priority: e.target.value as any })}>
            {PRIORITIES.map((t) => (
              <option key={t} value={t}>
                {cap(t)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-4 gap-3">
        <Field label="Due date">
          <Input type="date" value={a.due_date ?? ''} onChange={(e) => set({ due_date: e.target.value || null })} />
        </Field>
        <Field label="Due time">
          <Input type="time" value={a.due_time ?? ''} onChange={(e) => set({ due_time: e.target.value || null })} />
        </Field>
        <Field label="Estimate (min)">
          <Input type="number" min={0} step={5} value={a.estimated_minutes ?? 0} onChange={(e) => set({ estimated_minutes: Math.max(0, parseInt(e.target.value || '0', 10)) })} />
        </Field>
        <Field label="Status">
          <Select value={a.status} onChange={(e) => set({ status: e.target.value as any })}>
            {STATUSES.map((t) => (
              <option key={t} value={t}>
                {STATUS_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Academic classification">
          <Select value={a.classification ?? 'unclassified'} onChange={(e) => set({ classification: e.target.value as any })}>
            {CLASSIFICATIONS.map((c) => <option key={c} value={c}>{CLASSIFICATION_LABEL[c]}</option>)}
          </Select>
        </Field>
        <Field label="Format">
          <Select value={a.format ?? ''} onChange={(e) => set({ format: (e.target.value || null) as any })}>
            <option value="">—</option>
            {FORMATS.map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="Description">
        <Textarea rows={3} value={a.description ?? ''} onChange={(e) => set({ description: e.target.value })} placeholder="Task instructions, success criteria, links…" />
      </Field>
      <Field label="MYP criteria assessed">
        <div className="flex gap-2">
          {CRITERIA.map((c) => (
            <Checkbox key={c} checked={!!a.criteria?.includes(c)} onChange={(v) => set({ criteria: v ? [...(a.criteria ?? []), c].sort() : (a.criteria ?? []).filter((x) => x !== c) })} label={`Criterion ${c}`} />
          ))}
        </div>
      </Field>
      <Field label="Subtasks">
        <div className="space-y-1.5">
          {(a.subtasks ?? []).map((st, i) => (
            <div key={st.id} className="flex items-center gap-2">
              <Checkbox checked={st.done} onChange={(v) => set({ subtasks: a.subtasks!.map((x, j) => (j === i ? { ...x, done: v } : x)) })} />
              <Input className="!h-8" value={st.title} onChange={(e) => set({ subtasks: a.subtasks!.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
              <button type="button" className="text-subtle hover:text-danger" aria-label="Remove subtask" onClick={() => set({ subtasks: a.subtasks!.filter((_, j) => j !== i) })}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <div className="flex gap-2">
            <Input
              className="!h-8"
              value={sub}
              placeholder="Add a subtask and press Enter"
              onChange={(e) => setSub(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (sub.trim()) set({ subtasks: [...(a.subtasks ?? []), { id: uid(), title: sub.trim(), done: false }] });
                  setSub('');
                }
              }}
            />
          </div>
        </div>
      </Field>
      <details className="group">
        <summary className="cursor-pointer text-[13px] font-medium text-muted flex items-center gap-1.5 select-none">
          <Bell size={14} /> Reminders
        </summary>
        <div className="mt-3 space-y-3">
          <OffsetPickerForAssignment a={a} set={set} />
          <Field label="Extra reminder at a specific time (optional)">
            <Input type="datetime-local" value={a.custom_reminder_at ?? ''} onChange={(e) => set({ custom_reminder_at: e.target.value || null })} />
          </Field>
        </div>
      </details>
      {error && <div className="text-[13px] text-danger bg-danger/10 rounded-lg px-3 py-2">{error}</div>}
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!a.title?.trim()}>
          {a.id ? 'Save changes' : 'Create assignment'}
        </Button>
      </div>
    </form>
  );
}
function OffsetPickerForAssignment({ a, set }: { a: Partial<Assignment>; set: (p: Partial<Assignment>) => void }) {
  const s = useSettingsDefaults(a.type ?? 'homework');
  return <OffsetPicker value={a.reminder_offsets ?? null} onChange={(v) => set({ reminder_offsets: v })} defaults={s} />;
}
function useSettingsDefaults(type: string) {
  const s = useSettings().notifications;
  if (['project', 'essay', 'presentation'].includes(type)) return s.project;
  if (['assessment', 'test', 'lab'].includes(type)) return s.assessment;
  return s.homework;
}

/* ---------------- Event ---------------- */
export function EventForm({ initial, onDone }: { initial: Partial<CalEvent>; onDone: () => void }) {
  const { wall } = useNow();
  const startDefault = initial.start ?? `${wall.slice(0, 13)}:00`;
  const [e, setE] = useState<Partial<CalEvent>>({ kind: 'event', recurrence: 'none', start: startDefault, end: initial.end ?? addMinutesWall(startDefault, 60), ...initial });
  const [error, setError] = useState('');
  const { toast, confirm } = useDialogs();
  const notif = useSettings().notifications;
  const set = (p: Partial<CalEvent>) => setE((x) => ({ ...x, ...p }));
  const save = async () => {
    try {
      if (e.start && e.end && wallMinutes(e.end) < wallMinutes(e.start)) throw new Error('The event ends before it starts.');
      e.id ? await db.update('events', e.id, e) : await db.create('events', e);
      toast(e.id ? 'Event updated' : 'Event added');
      onDone();
    } catch (err: any) {
      setError(err.message);
    }
  };
  return (
    <div className="space-y-4">
      <Field label="Title">
        <Input data-autofocus value={e.title ?? ''} onChange={(x) => set({ title: x.target.value })} placeholder="e.g. Physics test, Football practice" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type">
          <Select value={e.kind} onChange={(x) => set({ kind: x.target.value as any })}>
            {EVENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {cap(k)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Subject">
          <SubjectSelect value={e.subject_id ?? null} onChange={(v) => set({ subject_id: v })} />
        </Field>
      </div>
      {e.kind === 'exam_session' && (
        <Field label="During this exam window" hint="Your Week A/B timetable is never changed — this only affects what is shown.">
          <Select aria-label="Exam window display" value={(e as any).exam_display ?? 'alongside'} onChange={(x) => set({ exam_display: x.target.value } as any)}>
            <option value="alongside">Show exams alongside normal lessons</option>
            <option value="instead">Show the exam timetable instead of lessons</option>
          </Select>
        </Field>
      )}
      <Checkbox checked={!!e.all_day} onChange={(v) => set({ all_day: v, start: `${e.start!.slice(0, 10)}T${v ? '00:00' : '09:00'}`, end: `${e.end!.slice(0, 10)}T${v ? '23:59' : '10:00'}` })} label="All day" />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Starts">
          {e.all_day ? (
            <Input type="date" value={e.start!.slice(0, 10)} onChange={(x) => set({ start: `${x.target.value}T00:00`, end: `${x.target.value}T23:59` })} />
          ) : (
            <Input
              type="datetime-local"
              value={e.start}
              onChange={(x) => {
                const dur = wallMinutes(e.end!) - wallMinutes(e.start!);
                set({ start: x.target.value, end: addMinutesWall(x.target.value, Math.max(dur, 15)) });
              }}
            />
          )}
        </Field>
        <Field label="Ends">{e.all_day ? <Input type="date" value={e.end!.slice(0, 10)} onChange={(x) => set({ end: `${x.target.value}T23:59` })} /> : <Input type="datetime-local" value={e.end} onChange={(x) => set({ end: x.target.value })} />}</Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Repeats">
          <Select value={e.recurrence} onChange={(x) => set({ recurrence: x.target.value as any })}>
            <option value="none">Does not repeat</option>
            <option value="daily">Every day</option>
            <option value="weekly">Every week</option>
          </Select>
        </Field>
        {e.recurrence !== 'none' && (
          <Field label="Until (optional)">
            <Input type="date" value={e.recurrence_until ?? ''} onChange={(x) => set({ recurrence_until: x.target.value || null })} />
          </Field>
        )}
      </div>
      <Field label="Location">
        <Input value={e.location ?? ''} onChange={(x) => set({ location: x.target.value })} />
      </Field>
      {!e.all_day && (
        <Field label="Reminders">
          <OffsetPicker value={e.reminder_offsets ?? null} onChange={(v) => set({ reminder_offsets: v })} defaults={notif.event} />
        </Field>
      )}
      <Field label="Notes">
        <Textarea rows={2} value={e.notes ?? ''} onChange={(x) => set({ notes: x.target.value })} />
      </Field>
      {error && <div className="text-[13px] text-danger bg-danger/10 rounded-lg px-3 py-2">{error}</div>}
      <div className="flex justify-between pt-1">
        <div>
          {e.id && (
            <Button
              variant="ghost"
              icon={Trash2}
              className="!text-danger"
              onClick={async () => {
                if (await confirm({ title: 'Delete event?', message: e.recurrence !== 'none' ? 'This deletes every occurrence of the repeating event.' : `“${e.title}” will be removed.`, danger: true, confirmLabel: 'Delete' })) {
                  await db.remove('events', e.id!);
                  toast('Event deleted');
                  onDone();
                }
              }}
            >
              Delete
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button onClick={onDone}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!e.title?.trim()}>
            {e.id ? 'Save' : 'Add event'}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Study session ---------------- */
export function SessionForm({ initial, onDone }: { initial: Partial<StudySession>; onDone: () => void }) {
  const { wall } = useNow();
  const assignments = useTable('assignments').filter((a) => !a.archived && a.status !== 'done');
  const exams = useTable('exams');
  const st = initial.start ?? `${wall.slice(0, 11)}${String(Math.min(23, +wall.slice(11, 13) + 1)).padStart(2, '0')}:00`;
  const [s, setS] = useState<Partial<StudySession>>({ status: 'planned', recurrence: 'none', start: st, end: initial.end ?? addMinutesWall(st, 45), ...initial });
  const [error, setError] = useState('');
  const { toast, confirm } = useDialogs();
  const set = (p: Partial<StudySession>) => setS((x) => ({ ...x, ...p }));
  const save = async () => {
    try {
      if (wallMinutes(s.end!) <= wallMinutes(s.start!)) throw new Error('The session must end after it starts.');
      const row = { ...s, title: s.title?.trim() || 'Study session' };
      if (row.status === 'completed' && !row.actual_minutes) row.actual_minutes = wallMinutes(row.end!) - wallMinutes(row.start!);
      s.id ? await db.update('study_sessions', s.id, row) : await db.create('study_sessions', row);
      toast(s.id ? 'Session updated' : 'Study session planned');
      onDone();
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <div className="space-y-4">
      <Field label="What will you study?">
        <Input data-autofocus value={s.title ?? ''} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Organic chemistry flashcards" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Subject">
          <SubjectSelect value={s.subject_id ?? null} onChange={(v) => set({ subject_id: v })} />
        </Field>
        <Field label="Linked assignment or exam">
          <Select
            value={s.assignment_id ? 'a:' + s.assignment_id : s.exam_id ? 'e:' + s.exam_id : ''}
            onChange={(e) => {
              const v = e.target.value;
              const a = v.startsWith('a:') ? assignments.find((x) => x.id === v.slice(2)) : null;
              const ex = v.startsWith('e:') ? exams.find((x) => x.id === v.slice(2)) : null;
              set({ assignment_id: a?.id ?? null, exam_id: ex?.id ?? null, subject_id: a?.subject_id ?? ex?.subject_id ?? s.subject_id ?? null, title: s.title || a?.title || (ex ? 'Revise: ' + ex.title : '') });
            }}
          >
            <option value="">None</option>
            <optgroup label="Assignments">
              {assignments.map((a) => (
                <option key={a.id} value={'a:' + a.id}>
                  {a.title}
                </option>
              ))}
            </optgroup>
            <optgroup label="Exams">
              {exams.map((x) => (
                <option key={x.id} value={'e:' + x.id}>
                  {x.title}
                </option>
              ))}
            </optgroup>
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Starts">
          <Input
            type="datetime-local"
            value={s.start}
            onChange={(e) => {
              const dur = wallMinutes(s.end!) - wallMinutes(s.start!);
              set({ start: e.target.value, end: addMinutesWall(e.target.value, Math.max(15, dur)) });
            }}
          />
        </Field>
        <Field label="Ends">
          <Input type="datetime-local" value={s.end} onChange={(e) => set({ end: e.target.value })} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Status">
          <Select value={s.status} onChange={(e) => set({ status: e.target.value as any })}>
            {['planned', 'completed', 'missed', 'cancelled'].map((x) => (
              <option key={x} value={x}>
                {cap(x)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Repeats">
          <Select value={s.recurrence} onChange={(e) => set({ recurrence: e.target.value as any })}>
            <option value="none">Once</option>
            <option value="weekly">Every week</option>
          </Select>
        </Field>
      </div>
      {s.recurrence === 'weekly' && (
        <Field label="Repeat until (optional)">
          <Input type="date" value={s.recurrence_until ?? ''} onChange={(e) => set({ recurrence_until: e.target.value || null })} />
        </Field>
      )}
      {s.status === 'completed' && (
        <Field label="Minutes actually studied">
          <Input type="number" min={0} value={s.actual_minutes ?? 0} onChange={(e) => set({ actual_minutes: Math.max(0, parseInt(e.target.value || '0', 10)) })} />
        </Field>
      )}
      {s.reason && <div className="text-[12.5px] text-muted bg-hover rounded-lg px-3 py-2">Planner note: {s.reason}</div>}
      {error && <div className="text-[13px] text-danger bg-danger/10 rounded-lg px-3 py-2">{error}</div>}
      <div className="flex justify-between pt-1">
        <div>
          {s.id && (
            <Button
              variant="ghost"
              icon={Trash2}
              className="!text-danger"
              onClick={async () => {
                if (await confirm({ title: 'Delete study session?', message: 'If you just want to skip it, set its status to Cancelled instead so your history stays accurate.', danger: true, confirmLabel: 'Delete' })) {
                  await db.remove('study_sessions', s.id!);
                  onDone();
                }
              }}
            >
              Delete
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button onClick={onDone}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            {s.id ? 'Save' : 'Plan session'}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Assessment result ---------------- */
const SOURCE_LABEL = { assessment: 'Assessment result', estimate: 'My estimate', teacher_confirmed: 'Teacher-confirmed levels', hypothetical: 'Hypothetical' } as const;
export function AssessmentForm({ initial, onDone }: { initial: Partial<Assessment>; onDone: () => void }) {
  const { today } = useNow();
  const subjects = useSubjects();
  const [a, setA] = useState<Partial<Assessment>>({ date: today, source: 'assessment', kind: 'summative', levels: { A: null, B: null, C: null, D: null }, max_levels: { A: 8, B: 8, C: 8, D: 8 }, ...initial });
  const [error, setError] = useState('');
  const { toast, confirm } = useDialogs();
  const set = (p: Partial<Assessment>) => setA((x) => ({ ...x, ...p }));
  const subj = subjects.get(a.subject_id);
  const crit = activeCriteria(subj);
  const lv = a.levels!;
  const complete = crit.every((c) => lv[c] !== null);
  const total = crit.reduce((s, c) => s + (lv[c] ?? 0), 0);
  const save = async () => {
    try {
      if (!a.subject_id) throw new Error('Choose a subject.');
      a.id ? await db.update('assessments', a.id, a) : await db.create('assessments', a);
      toast('Saved');
      onDone();
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Subject">
          <SubjectSelect allowNone={false} value={a.subject_id ?? null} onChange={(v) => set({ subject_id: v ?? undefined })} />
        </Field>
        <Field label="Date">
          <Input type="date" value={a.date} onChange={(e) => set({ date: e.target.value })} />
        </Field>
      </div>
      <Field label="Title">
        <Input data-autofocus value={a.title ?? ''} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Unit 3 test — Quadratics" />
      </Field>
      <Field label="What kind of record is this?" hint={a.source === 'teacher_confirmed' ? 'Use this for levels your teacher has confirmed (e.g. report-card criterion levels).' : a.source === 'estimate' ? 'Your own prediction; kept separate from real results.' : a.source === 'hypothetical' ? 'A “what if” scenario. Never counted in any summary.' : 'A marked task. Counted in your indicative grade.'}>
        <Segmented value={a.source!} onChange={(v) => set({ source: v })} size="sm" options={(Object.keys(SOURCE_LABEL) as (keyof typeof SOURCE_LABEL)[]).map((k) => ({ value: k, label: SOURCE_LABEL[k] }))} />
      </Field>
      <div>
        <span className="label">Criterion levels (leave blank if not assessed)</span>
        <div className="grid grid-cols-4 gap-3">
          {CRITERIA.map((c) => {
            const on = crit.includes(c);
            return (
              <div key={c} className={cx('rounded-xl border border-line p-3', !on && 'opacity-40')}>
                <div className="text-[12px] font-semibold">Criterion {c}</div>
                <div className="text-[11px] text-subtle truncate mb-2" title={subj?.criteria_names[c]}>
                  {subj?.criteria_names[c] ?? '—'}
                </div>
                <div className="flex items-center gap-1">
                  <Input
                    aria-label={`Criterion ${c} level`}
                    disabled={!on}
                    type="number"
                    min={0}
                    max={a.max_levels![c]}
                    className="!h-9 text-center text-[16px] font-semibold tabular"
                    value={lv[c] ?? ''}
                    onChange={(e) => {
                      const v = e.target.value === '' ? null : Math.max(0, Math.min(a.max_levels![c], parseInt(e.target.value, 10)));
                      set({ levels: { ...lv, [c]: Number.isNaN(v) ? null : v } as any });
                    }}
                  />
                  <span className="text-subtle text-[12px]">/</span>
                  <select
                    aria-label={`Criterion ${c} maximum`}
                    disabled={!on}
                    className="bg-transparent text-[12px] text-muted"
                    value={a.max_levels![c]}
                    onChange={(e) => set({ max_levels: { ...a.max_levels!, [c]: +e.target.value } as any })}
                  >
                    {[8, 7, 6, 5, 4].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
        </div>
        <div className="text-[12.5px] text-muted mt-2">
          {complete && crit.every((c) => a.max_levels![c] === 8)
            ? `Total ${total}/${crit.length * 8} → indicative grade ${gradeFromTotal(total, boundariesFor(subj))} (not an official IB grade).`
            : complete
              ? 'Some criteria are marked out of fewer than 8 levels; they are scaled to 0–8 in summaries.'
              : 'A grade is only shown for a task when every criterion was assessed.'}
        </div>
      </div>
      <Field label="Teacher feedback">
        <Textarea rows={3} value={a.feedback ?? ''} onChange={(e) => set({ feedback: e.target.value })} placeholder="What went well, what to improve…" />
      </Field>
      {error && <div className="text-[13px] text-danger bg-danger/10 rounded-lg px-3 py-2">{error}</div>}
      <div className="flex justify-between pt-1">
        <div>
          {a.id && (
            <Button
              variant="ghost"
              icon={Trash2}
              className="!text-danger"
              onClick={async () => {
                if (await confirm({ title: 'Delete this record?', danger: true, confirmLabel: 'Delete' })) {
                  await db.remove('assessments', a.id!);
                  onDone();
                }
              }}
            >
              Delete
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button onClick={onDone}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!a.title?.trim() || !a.subject_id}>
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Exam ---------------- */
export function ExamForm({ initial, onDone }: { initial: Partial<Exam>; onDone: (e?: Exam) => void }) {
  const { today } = useNow();
  const [e, setE] = useState<Partial<Exam>>({ date: today, duration_minutes: 90, revision_minutes_goal: 300, topics: [], ...initial });
  const [error, setError] = useState('');
  const set = (p: Partial<Exam>) => setE((x) => ({ ...x, ...p }));
  const save = async () => {
    try {
      const row = e.id ? await db.update('exams', e.id, e) : await db.create('exams', e);
      onDone(row);
    } catch (err: any) {
      setError(err.message);
    }
  };
  return (
    <div className="space-y-4">
      <Field label="Exam">
        <Input data-autofocus value={e.title ?? ''} onChange={(x) => set({ title: x.target.value })} placeholder="e.g. Mathematics eAssessment" />
      </Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Subject">
          <SubjectSelect value={e.subject_id ?? null} onChange={(v) => set({ subject_id: v })} />
        </Field>
        <Field label="Date">
          <Input type="date" value={e.date} onChange={(x) => set({ date: x.target.value })} />
        </Field>
        <Field label="Start time">
          <Input type="time" value={e.time ?? ''} onChange={(x) => set({ time: x.target.value || null })} />
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Duration (min)">
          <Input type="number" min={0} value={e.duration_minutes} onChange={(x) => set({ duration_minutes: Math.max(0, +x.target.value) })} />
        </Field>
        <Field label="Revision goal (min)" hint="Used by the planner">
          <Input type="number" min={0} step={30} value={e.revision_minutes_goal} onChange={(x) => set({ revision_minutes_goal: Math.max(0, +x.target.value) })} />
        </Field>
        <Field label="Location">
          <Input value={e.location ?? ''} onChange={(x) => set({ location: x.target.value })} />
        </Field>
      </div>
      {error && <div className="text-[13px] text-danger bg-danger/10 rounded-lg px-3 py-2">{error}</div>}
      <div className="flex justify-end gap-2">
        <Button onClick={() => onDone()}>Cancel</Button>
        <Button variant="primary" onClick={save} disabled={!e.title?.trim()}>
          {e.id ? 'Save' : 'Add exam'}
        </Button>
      </div>
    </div>
  );
}

/* ---------------- Editors context: open any editor from anywhere ---------------- */
type EditorState =
  | { kind: 'assignment'; initial: Partial<Assignment> }
  | { kind: 'event'; initial: Partial<CalEvent> }
  | { kind: 'session'; initial: Partial<StudySession> }
  | { kind: 'assessment'; initial: Partial<Assessment> }
  | { kind: 'exam'; initial: Partial<Exam> }
  | null;
const EdCtx = createContext<{ open: (s: NonNullable<EditorState>) => void }>(null as any);
export const useEditors = () => useContext(EdCtx);

export function EditorsProvider({ children }: { children: ReactNode }) {
  const [st, setSt] = useState<EditorState>(null);
  const open = useCallback((s: NonNullable<EditorState>) => setSt(s), []);
  const close = () => setSt(null);
  const titles = { assignment: st?.initial && (st.initial as any).id ? 'Edit assignment' : 'New assignment', event: (st?.initial as any)?.id ? 'Edit event' : 'New event', session: (st?.initial as any)?.id ? 'Study session' : 'Plan a study session', assessment: 'Assessment record', exam: (st?.initial as any)?.id ? 'Edit exam' : 'Register an exam' };
  return (
    <EdCtx.Provider value={{ open }}>
      {children}
      <Modal open={!!st} onClose={close} title={st ? titles[st.kind] : ''} width={st?.kind === 'assessment' || st?.kind === 'assignment' ? 680 : 560}>
        {st?.kind === 'assignment' && <AssignmentForm initial={st.initial} onSaved={close} onCancel={close} />}
        {st?.kind === 'event' && <EventForm initial={st.initial} onDone={close} />}
        {st?.kind === 'session' && <SessionForm initial={st.initial} onDone={close} />}
        {st?.kind === 'assessment' && <AssessmentForm initial={st.initial} onDone={close} />}
        {st?.kind === 'exam' && <ExamForm initial={st.initial} onDone={close} />}
      </Modal>
    </EdCtx.Provider>
  );
}

export { Plus };
