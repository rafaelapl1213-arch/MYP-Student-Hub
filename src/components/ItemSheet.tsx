import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Repeat2, Undo2, Trash2, Check, X, ExternalLink, Pencil } from 'lucide-react';
import { Badge, Button, Field, Input, Modal, Select, useDialogs } from './ui';
import { useEditors } from './editors';
import { db } from '../lib/api';
import { useNav } from '../lib/nav';
import { useTable, useSubjects } from '../lib/store';
import { useQuickAdd, CATCH_UP_STATUS_LABEL } from './QuickAdd';
import { CATEGORIES, CATEGORY_META, assignmentCategory, eventCategory, changeType, changeTypeWarning, undoChangeType, type Category, type Store } from '../../shared/records';
import { PROJECT_LABEL, REMINDER_REPEATS } from '../../shared/schema';

type Ref = { table: 'assignments' | 'events' | 'reminders'; id: string };
const Ctx = createContext<{ open: (r: Ref) => void }>(null as any);
export const useItemSheet = () => useContext(Ctx);

export function ItemSheetProvider({ children }: { children: ReactNode }) {
  const [ref, setRef] = useState<Ref | null>(null);
  const open = useCallback((r: Ref) => setRef(r), []);
  return (
    <Ctx.Provider value={{ open }}>
      {children}
      {ref && <ItemSheet key={`${ref.table}:${ref.id}`} r={ref} onClose={() => setRef(null)} onRef={setRef} />}
    </Ctx.Provider>
  );
}

const store: Store = { get: (t, id) => db.get(t as any, id), create: (t, r) => db.create(t as any, r), update: (t, id, p) => db.update(t as any, id, p), remove: (t, id) => db.remove(t as any, id) };

/** One sheet for any task, meeting, event or reminder: status, Change type (reversible), delete. */
function ItemSheet({ r, onClose, onRef }: { r: Ref; onClose: () => void; onRef: (r: Ref) => void }) {
  const rows = useTable(r.table) as any[];
  const allTasks = useTable('assignments');
  const quick = useQuickAdd();
  const assessments = useTable('assessments');
  const { get } = useSubjects();
  const ed = useEditors();
  const { navigate } = useNav();
  const { toast, confirm } = useDialogs();
  const x = rows.find((y) => y.id === r.id);
  const [to, setTo] = useState<Category | ''>('');
  if (!x) return null;
  const cat: Category = r.table === 'assignments' ? assignmentCategory(x) : r.table === 'events' ? eventCategory(x) : 'reminder';
  const linked = r.table === 'assignments' ? assessments.filter((a) => a.assignment_id === x.id).length : 0;
  const warn = to ? changeTypeWarning({ table: r.table, id: x.id, classification: x.classification }, to, linked) : null;
  const when = r.table === 'assignments' ? [x.due_date, x.start_time ?? x.due_time].filter(Boolean).join(' ') || 'No date' : r.table === 'events' ? (x.all_day ? `${x.start.slice(0, 10)} · all day` : `${x.start.replace('T', ' ')}–${x.end.slice(11)}`) : `${x.at.replace('T', ' ')}${x.repeat !== 'none' ? ` · repeats ${x.repeat}` : ''}`;
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast(msg);
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  const doChange = async () => {
    if (!to) return;
    if (warn && !(await confirm({ title: `Change to ${CATEGORY_META[to].label.toLowerCase()}?`, message: warn, confirmLabel: 'Change type' }))) return;
    await act(async () => onRef(await changeType(store, r, to)), `Changed to ${CATEGORY_META[to].label.toLowerCase()} — you can undo it here`);
    setTo('');
  };
  const del = async () => {
    if (!(await confirm({ title: 'Delete this item?', message: 'It is removed from this device and, if you sync, from your other devices.', confirmLabel: 'Delete', danger: true }))) return;
    await act(() => db.remove(r.table, r.id), 'Deleted');
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={x.title} description={when} width={520}>
      <div className="space-y-4 text-[13px]">
        <div className="flex flex-wrap gap-2 items-center">
          <span className="chip border" style={{ color: CATEGORY_META[cat].color, borderColor: CATEGORY_META[cat].color + '55', background: CATEGORY_META[cat].color + '12' }}>{CATEGORY_META[cat].icon} {CATEGORY_META[cat].label}</span>
          {x.subject_id && <Badge tone="muted">{get(x.subject_id)?.name}</Badge>}
          {x.project && <Badge tone="muted">{PROJECT_LABEL[x.project as keyof typeof PROJECT_LABEL]}</Badge>}
          {r.table === 'events' && <Badge tone={x.status === 'cancelled' ? 'danger' : 'muted'}>{x.status}</Badge>}
          {r.table === 'reminders' && <Badge tone="muted">{x.status}</Badge>}
        </div>
        {(x.notes || x.description || x.agenda || x.participants || x.location || x.meeting_link) && (
          <div className="space-y-1 text-muted">
            {x.participants && <div>With: <span className="text-ink">{x.participants}</span></div>}
            {x.location && <div>Where: <span className="text-ink">{x.location}</span></div>}
            {x.meeting_link && <div>Link: <a className="text-accent underline" href={x.meeting_link} target="_blank" rel="noreferrer">{x.meeting_link}</a></div>}
            {(x.notes || x.description) && <div className="whitespace-pre-wrap text-ink">{x.notes || x.description}</div>}
            {x.agenda && <div className="whitespace-pre-wrap">Agenda: <span className="text-ink">{x.agenda}</span></div>}
          </div>
        )}
        {r.table === 'assignments' && x.catch_up && (
          <div className="rounded-lg border border-line px-3 py-2" data-testid="catchup-info">
            <Badge tone="warn">Catch-up</Badge>{' '}
            {x.original_id ? <>replaces <button className="text-accent underline" onClick={() => onRef({ table: 'assignments', id: x.original_id })}>{allTasks.find((t) => t.id === x.original_id)?.title ?? 'the original assessment'}</button> — its result counts instead of the original's.</> : 'Not linked to an original assessment.'}
          </div>
        )}
        {r.table === 'assignments' && !x.catch_up && x.item_type === 'assessment' && (
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Catch-up status">
              <Select aria-label="Catch-up status" value={x.catch_up_status ?? ''} onChange={(e) => db.update('assignments', x.id, { catch_up_status: e.target.value || null } as any)}>
                <option value="">Not applicable</option>
                {Object.entries(CATCH_UP_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            {!allTasks.some((t) => t.catch_up && t.original_id === x.id) && <Button size="sm" onClick={() => (onClose(), quick.open('catchup', { original_id: x.id, subject_id: x.subject_id, criteria: x.criteria ?? [], classification: x.classification === 'formative' ? 'formative' : 'summative', teacher: x.teacher ?? '', title: x.title }))}>Schedule catch-up</Button>}
          </div>
        )}
        {r.table === 'reminders' && <ReminderEdit x={x} />}
        <div className="flex flex-wrap gap-2">
          {r.table === 'assignments' && <Button size="sm" icon={ExternalLink} onClick={() => (onClose(), navigate('task', { id: x.id }))}>Open details</Button>}
          {r.table === 'events' && <Button size="sm" icon={Pencil} onClick={() => (onClose(), ed.open({ kind: 'event', initial: x }))}>Edit</Button>}
          {r.table === 'assignments' && x.status !== 'done' && <Button size="sm" icon={Check} onClick={() => act(() => db.update('assignments', x.id, { status: 'done', completed_at: new Date().toISOString() }), 'Completed')}>Mark complete</Button>}
          {r.table === 'assignments' && x.status === 'done' && <Button size="sm" onClick={() => act(() => db.update('assignments', x.id, { status: 'todo', completed_at: null }), 'Reopened')}>Reopen</Button>}
          {r.table === 'events' && x.status === 'scheduled' && <Button size="sm" icon={Check} onClick={() => act(() => db.update('events', x.id, { status: cat === 'meeting' ? 'attended' : 'completed' }), 'Updated')}>{cat === 'meeting' ? 'Attended' : 'Completed'}</Button>}
          {r.table === 'events' && x.status === 'scheduled' && <Button size="sm" icon={X} onClick={() => act(() => db.update('events', x.id, { status: 'cancelled' }), 'Cancelled — reminders are off')}>Cancel</Button>}
          {r.table === 'events' && x.status !== 'scheduled' && <Button size="sm" onClick={() => act(() => db.update('events', x.id, { status: 'scheduled' }), 'Scheduled again')}>Back to scheduled</Button>}
          {r.table === 'reminders' && x.status === 'active' && <Button size="sm" icon={Check} onClick={() => act(() => db.update('reminders', x.id, { status: 'done', completed_at: new Date().toISOString() }), 'Done')}>Mark done</Button>}
          {r.table === 'reminders' && x.status === 'active' && <Button size="sm" icon={X} onClick={() => act(() => db.update('reminders', x.id, { status: 'dismissed' }), 'Dismissed')}>Dismiss</Button>}
          {r.table === 'reminders' && x.status !== 'active' && <Button size="sm" onClick={() => act(() => db.update('reminders', x.id, { status: 'active', completed_at: null }), 'Active again')}>Reactivate</Button>}
          <Button size="sm" variant="ghost" icon={Trash2} onClick={del}>Delete</Button>
        </div>
        <div className="border-t border-line pt-3">
          <div className="section-title mb-1.5">Change type</div>
          <div className="flex gap-2 items-end">
            <Select className="!w-48" value={to} onChange={(e) => setTo(e.target.value as any)} aria-label="Change type to">
              <option value="">Choose…</option>
              {CATEGORIES.filter((c) => c !== cat).map((c) => <option key={c} value={c}>{CATEGORY_META[c].label}</option>)}
            </Select>
            <Button size="sm" icon={Repeat2} disabled={!to} onClick={doChange}>Change</Button>
            {x.converted_from && <Button size="sm" variant="ghost" icon={Undo2} onClick={() => act(async () => onRef(await undoChangeType(store, r)), 'Change undone')}>Undo change</Button>}
          </div>
          {warn && <div className="mt-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12.5px]">{warn}</div>}
          <div className="text-[11.5px] text-subtle mt-1.5">Nothing is lost: the original is kept so the change can be undone. Tasks, meetings, events and reminders never count toward grades.</div>
        </div>
      </div>
    </Modal>
  );
}

function ReminderEdit({ x }: { x: any }) {
  const save = (p: any) => db.update('reminders', x.id, p);
  return (
    <div className="grid grid-cols-3 gap-2">
      <Field label="Date"><Input type="date" value={x.at.slice(0, 10)} onChange={(e) => e.target.value && save({ at: `${e.target.value}T${x.at.slice(11)}` })} /></Field>
      <Field label="Time"><Input type="time" value={x.at.slice(11, 16)} onChange={(e) => e.target.value && save({ at: `${x.at.slice(0, 10)}T${e.target.value}` })} /></Field>
      <Field label="Repeats"><Select value={x.repeat} onChange={(e) => save({ repeat: e.target.value })}>{REMINDER_REPEATS.map((k) => <option key={k} value={k}>{k}</option>)}</Select></Field>
    </div>
  );
}
