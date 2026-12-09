import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button, Field, Input, Modal, Segmented, Select, Textarea, cx, useDialogs } from './ui';
import { db } from '../lib/api';
import { BLOCK_AVAILABILITY, type TimeBlock } from '../../shared/schema';
import { editOccurrence, deleteOccurrence } from '../../shared/blocks';
import { weekday } from '../../shared/dates';

export const AVAILABILITY_LABEL: Record<(typeof BLOCK_AVAILABILITY)[number], string> = { busy: 'Busy', study: 'Available for study', flexible: 'Flexible', personal: 'Personal time' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const COLORS = ['#64748b', '#0ea5e9', '#16a34a', '#a855f7', '#f59e0b', '#ec4899', '#14b8a6'];

/**
 * Personal time blocks (sports, music, chores, sleep…): no subject, grade or other academic field. A recurring block
 * opened from one occurrence asks whether a change is for that occurrence or the whole series.
 */
export function TimeBlockEditor({ block, occurrence, draft, onClose }: { block?: TimeBlock | null; occurrence?: { seriesDate: string; date: string; start: string; end: string } | null; draft?: { date: string; start: string; end: string } | null; onClose: () => void }) {
  const { toast, confirm } = useDialogs();
  const existing = block ?? null;
  const recurring = !!existing && existing.repeat !== 'none';
  const [scope, setScope] = useState<'one' | 'series'>(recurring && occurrence ? 'one' : 'series');
  const d0 = draft?.date ?? occurrence?.date ?? existing?.start_date ?? '';
  const [b, setB] = useState(() => ({
    title: existing?.title ?? '', category: existing?.category ?? '', description: existing?.description ?? '', color: existing?.color ?? COLORS[0],
    start_time: occurrence?.start ?? draft?.start ?? existing?.start_time ?? '16:00', end_time: occurrence?.end ?? draft?.end ?? existing?.end_time ?? '17:00',
    start_date: existing?.start_date ?? d0, until: existing?.until ?? null as string | null, repeat: existing?.repeat ?? ('none' as TimeBlock['repeat']),
    days: existing?.days ?? (d0 ? [weekday(d0)] : []), week: existing?.week ?? (null as 'A' | 'B' | null), interval_weeks: existing?.interval_weeks ?? 1,
    availability: existing?.availability ?? ('busy' as TimeBlock['availability']), reminder_minutes: existing?.reminder_minutes ?? null as number | null,
  }));
  const [occDate, setOccDate] = useState(occurrence?.date ?? d0);
  const one = recurring && scope === 'one';
  const save = async () => {
    if (!b.title.trim()) return toast('Give the block a title', 'danger');
    try {
      if (existing && one && occurrence) await db.update('time_blocks', existing.id, editOccurrence(existing, occurrence.seriesDate, { date: occDate, start_time: b.start_time, end_time: b.end_time, title: b.title !== existing.title ? b.title : null }));
      else if (existing) await db.update('time_blocks', existing.id, { ...b, title: b.title.trim() });
      else await db.create('time_blocks', { ...b, title: b.title.trim() });
      toast('Saved');
      onClose();
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  const remove = async () => {
    if (!existing) return;
    if (one && occurrence) {
      await db.update('time_blocks', existing.id, deleteOccurrence(existing, occurrence.seriesDate));
      toast('This occurrence was removed');
    } else {
      if (!(await confirm({ title: `Delete “${existing.title}”${recurring ? ' and all its occurrences' : ''}?`, message: 'Only this personal block is removed. Tasks, study records and lessons are not affected.', danger: true, confirmLabel: 'Delete' }))) return;
      await db.remove('time_blocks', existing.id);
      toast('Deleted');
    }
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={existing ? 'Edit time block' : 'New time block'} width={560} footer={<div className="flex w-full justify-between">{existing ? <Button variant="ghost" className="!text-danger" icon={Trash2} onClick={remove}>{one ? 'Delete this occurrence' : 'Delete'}</Button> : <span />}<div className="flex gap-2"><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></div></div>}>
      <div className="space-y-3">
        {recurring && occurrence && <Segmented value={scope} onChange={setScope} options={[{ value: 'one', label: 'This occurrence' }, { value: 'series', label: 'Whole series' }]} />}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Title"><Input autoFocus value={b.title} placeholder="e.g. Football practice" onChange={(e) => setB({ ...b, title: e.target.value })} /></Field>
          {!one && <Field label="Category (optional)"><Input value={b.category} placeholder="Sport, music, family…" onChange={(e) => setB({ ...b, category: e.target.value })} /></Field>}
        </div>
        <div className="grid grid-cols-3 gap-3">
          {one ? <Field label="Date"><Input type="date" value={occDate} onChange={(e) => setOccDate(e.target.value)} /></Field> : <Field label={b.repeat === 'none' ? 'Date' : 'Starts on'}><Input type="date" value={b.start_date} onChange={(e) => setB({ ...b, start_date: e.target.value })} /></Field>}
          <Field label="Start"><Input type="time" value={b.start_time} onChange={(e) => setB({ ...b, start_time: e.target.value })} /></Field>
          <Field label="End" hint={b.end_time <= b.start_time ? 'Ends the next day' : undefined}><Input type="time" value={b.end_time} onChange={(e) => setB({ ...b, end_time: e.target.value })} /></Field>
        </div>
        {!one && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Repeats"><Select value={b.repeat} onChange={(e) => setB({ ...b, repeat: e.target.value as any })}><option value="none">Does not repeat</option><option value="daily">Every day</option><option value="weekdays">Weekdays (Mon–Fri)</option><option value="weekends">Weekends</option><option value="days">Selected days</option></Select></Field>
              {b.repeat !== 'none' && <Field label="Until (optional)"><Input type="date" value={b.until ?? ''} onChange={(e) => setB({ ...b, until: e.target.value || null })} /></Field>}
            </div>
            {b.repeat === 'days' && <div className="flex gap-1">{DAYS.map((d, i) => <button key={d} type="button" aria-pressed={b.days.includes(i)} onClick={() => setB({ ...b, days: b.days.includes(i) ? b.days.filter((x) => x !== i) : [...b.days, i].sort() })} className={cx('h-8 w-11 rounded-lg text-[12.5px] border', b.days.includes(i) ? 'bg-accent text-accent-ink border-accent' : 'border-line text-muted')}>{d}</button>)}</div>}
            {b.repeat !== 'none' && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Which weeks"><Select value={b.week ?? ''} onChange={(e) => setB({ ...b, week: (e.target.value || null) as any })}><option value="">Week A and Week B</option><option value="A">Week A only</option><option value="B">Week B only</option></Select></Field>
                <Field label="Every"><Select value={b.interval_weeks} onChange={(e) => setB({ ...b, interval_weeks: +e.target.value })}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n === 1 ? 'week' : `${n} weeks`}</option>)}</Select></Field>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="During this time I am"><Select value={b.availability} onChange={(e) => setB({ ...b, availability: e.target.value as any })}>{BLOCK_AVAILABILITY.map((a) => <option key={a} value={a}>{AVAILABILITY_LABEL[a]}</option>)}</Select></Field>
              <Field label="Reminder"><Select value={b.reminder_minutes ?? ''} onChange={(e) => setB({ ...b, reminder_minutes: e.target.value === '' ? null : +e.target.value })}><option value="">None</option>{[5, 10, 15, 30, 60].map((m) => <option key={m} value={m}>{m} min before</option>)}</Select></Field>
            </div>
            <Field label="Colour"><div className="flex gap-1.5">{COLORS.map((c) => <button key={c} type="button" aria-label={`Colour ${c}`} onClick={() => setB({ ...b, color: c })} className={cx('h-7 w-7 rounded-full border-2', b.color === c ? 'border-ink' : 'border-transparent')} style={{ background: c }} />)}</div></Field>
            <Field label="Description (optional)"><Textarea rows={2} value={b.description} onChange={(e) => setB({ ...b, description: e.target.value })} /></Field>
          </>
        )}
      </div>
    </Modal>
  );
}
