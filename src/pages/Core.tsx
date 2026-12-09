import { useState } from 'react';
import { Plus, Award, Trash2, Check } from 'lucide-react';
import { Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Textarea, Checkbox, Badge, Progress, useDialogs, Segmented } from '../components/ui';
import { SubjectSelect } from '../components/editors';
import { useAllTable, useYear } from '../lib/store';
import { db } from '../lib/api';
import { coreForYear } from '../../shared/years';
import { uid } from '../../shared/dates';
import type { CoreItem } from '../../shared/schema';

const KINDS = { tok: 'Theory of Knowledge', ee: 'Extended Essay', cas: 'CAS', ia: 'Internal assessments', coursework: 'Coursework', other: 'Other' } as const;
const STRANDS = ['Creativity', 'Activity', 'Service'];

/** IB Diploma core. Items belong to the Diploma cohort, so Year 2 continues Year 1’s progress. */
export function Core() {
  const { year } = useYear();
  const all = useAllTable('core_items');
  const items = coreForYear(all, year);
  const { confirm } = useDialogs();
  const [kind, setKind] = useState<keyof typeof KINDS>('ee');
  const [edit, setEdit] = useState<Partial<CoreItem> | null>(null);
  const shown = items.filter((i) => i.kind === kind);
  if (year?.programme !== 'ibdp') return <Empty icon={Award} title="IB core tools appear in IB Diploma years">Start an IB Diploma academic year to use TOK, EE, CAS and IA tracking. Your MYP Personal Project stays in its subject.</Empty>;
  const casHours = items.filter((i) => i.kind === 'cas').reduce((t, i) => t + i.hours, 0);
  return (
    <div>
      <PageHeader title="IB Core" subtitle="Theory of Knowledge, Extended Essay, CAS and internal assessments — carried across both Diploma years." actions={<Button variant="primary" icon={Plus} onClick={() => setEdit({ kind, cohort_id: year.cohort_id, academic_year_id: year.id, title: '', milestones: [] })}>Add</Button>} />
      <div className="mb-4 overflow-x-auto"><Segmented value={kind} onChange={setKind} options={(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((k) => ({ value: k, label: KINDS[k] }))} /></div>
      {kind === 'cas' && <div className="card px-4 py-3 mb-4 text-[13px]">{items.filter((i) => i.kind === 'cas').length} experiences · {casHours} hours logged · {STRANDS.map((s) => `${s}: ${items.filter((i) => i.kind === 'cas' && i.strand === s).length}`).join(' · ')}<div className="text-[11.5px] text-subtle mt-1">Check the current CAS requirements in your school’s CAS handbook; the app doesn’t assume a fixed rule.</div></div>}
      {shown.length ? (
        <div className="grid sm:grid-cols-2 gap-3">
          {shown.map((i) => {
            const pct = i.milestones.length ? (i.milestones.filter((m) => m.done).length / i.milestones.length) * 100 : i.status === 'completed' ? 100 : 0;
            return (
              <Card key={i.id} title={i.title} action={<Badge tone={i.status === 'completed' ? 'ok' : i.status === 'not_started' ? 'muted' : 'accent'}>{i.status.replace('_', ' ')}</Badge>}>
                <Progress value={pct} />
                <div className="space-y-1 mt-3">{i.milestones.map((m, k) => <Checkbox strike key={m.id} checked={m.done} onChange={(v) => db.update('core_items', i.id, { milestones: i.milestones.map((x, j) => (j === k ? { ...x, done: v } : x)) })} label={<span>{m.title}{m.due && <span className="text-subtle text-[12px]"> · {m.due}</span>}</span>} />)}</div>
                {i.kind === 'cas' && <div className="text-[12.5px] text-muted mt-2">{i.strand || 'No strand'} · {i.hours} h</div>}
                <div className="flex gap-2 mt-3"><Button size="sm" onClick={() => setEdit(i)}>Open</Button><Button size="sm" variant="ghost" icon={Trash2} onClick={async () => (await confirm({ title: 'Delete this item?', danger: true, confirmLabel: 'Delete' })) && db.remove('core_items', i.id)}>Delete</Button></div>
              </Card>
            );
          })}
        </div>
      ) : (
        <Empty icon={Award} title={`No ${KINDS[kind]} items yet`} />
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? edit.title : `New ${KINDS[kind]} item`} width={620} footer={<><Button onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" disabled={!edit?.title?.trim()} onClick={async () => { edit!.id ? await db.update('core_items', edit!.id, edit!) : await db.create('core_items', { ...edit, kind }); setEdit(null); }}>Save</Button></>}>
        {edit && <div className="space-y-3">
          <Field label="Title"><Input value={edit.title ?? ''} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder={kind === 'ee' ? 'Research question / working title' : kind === 'ia' ? 'e.g. Physics IA: pendulum damping' : ''} /></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Status"><Select value={edit.status ?? 'not_started'} onChange={(e) => setEdit({ ...edit, status: e.target.value as any })}><option value="not_started">Not started</option><option value="in_progress">In progress</option><option value="submitted">Submitted</option><option value="completed">Completed</option></Select></Field>
            <Field label="Due"><Input type="date" value={edit.due_date ?? ''} onChange={(e) => setEdit({ ...edit, due_date: e.target.value || null })} /></Field>
            {(kind === 'ia' || kind === 'ee') && <Field label="Subject"><SubjectSelect value={edit.subject_id ?? null} onChange={(v) => setEdit({ ...edit, subject_id: v })} /></Field>}
            {kind === 'cas' && <Field label="Strand"><Select value={edit.strand ?? ''} onChange={(e) => setEdit({ ...edit, strand: e.target.value })}><option value="">—</option>{STRANDS.map((s) => <option key={s}>{s}</option>)}</Select></Field>}
            {kind === 'cas' && <Field label="Hours"><Input type="number" min={0} value={edit.hours ?? 0} onChange={(e) => setEdit({ ...edit, hours: Math.max(0, +e.target.value || 0) })} /></Field>}
          </div>
          <Field label="Milestones">
            <div className="space-y-1">
              {(edit.milestones ?? []).map((m, k) => <div key={m.id} className="flex gap-2 items-center"><Checkbox checked={m.done} onChange={(v) => setEdit({ ...edit, milestones: edit.milestones!.map((x, j) => (j === k ? { ...x, done: v } : x)) })} /><Input className="!h-8" value={m.title} onChange={(e) => setEdit({ ...edit, milestones: edit.milestones!.map((x, j) => (j === k ? { ...x, title: e.target.value } : x)) })} /><Input className="!h-8 !w-40" type="date" value={m.due ?? ''} onChange={(e) => setEdit({ ...edit, milestones: edit.milestones!.map((x, j) => (j === k ? { ...x, due: e.target.value || null } : x)) })} /></div>)}
              <Button size="sm" variant="ghost" icon={Plus} onClick={() => setEdit({ ...edit, milestones: [...(edit.milestones ?? []), { id: uid(), title: '', due: null, done: false }] })}>Milestone</Button>
            </div>
          </Field>
          <Field label={kind === 'cas' ? 'Reflection' : 'Notes'}><Textarea rows={5} value={(kind === 'cas' ? edit.reflection : edit.notes) ?? ''} onChange={(e) => setEdit({ ...edit, [kind === 'cas' ? 'reflection' : 'notes']: e.target.value })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}
export { Check };
