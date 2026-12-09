import { useMemo, useState } from 'react';
import { Plus, Check, Circle } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Button, Empty, PageHeader, Segmented, Badge, cx, useDialogs } from '../components/ui';
import { useQuickAdd } from '../components/QuickAdd';
import { useItemSheet } from '../components/ItemSheet';
import { useNav } from '../lib/nav';
import { useNow, useSubjects, useTable } from '../lib/store';
import { db } from '../lib/api';
import { addDays } from '../../shared/dates';
import { CATEGORIES, CATEGORY_META, collectItems, filterItems, type Item, type ItemFilter, type ItemView } from '../../shared/records';
import { CLASSIFICATION_LABEL } from '../../shared/schema';

const VIEWS: { value: ItemView; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'week', label: 'This week' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'completed', label: 'Completed' },
  { value: 'nodate', label: 'No date' },
];

/** Tasks & Calendar list: every category in one place, each with its own label, icon and colour. */
export function Agenda() {
  const { route, navigate } = useNav();
  const assignments = useTable('assignments');
  const events = useTable('events');
  const reminders = useTable('reminders');
  const { today, wall } = useNow();
  const { get } = useSubjects();
  const quick = useQuickAdd();
  const sheet = useItemSheet();
  const { toast } = useDialogs();
  const [filter, setFilter] = useState<ItemFilter>((route.params.type as any) ?? 'all');
  const [view, setView] = useState<ItemView>(route.params.filter === 'overdue' ? 'overdue' : ((route.params.view as any) ?? 'upcoming'));
  const items = useMemo(() => collectItems({ assignments, events, reminders }, addDays(today, -400), addDays(today, 400)), [assignments, events, reminders, today]);
  const list = filterItems(items, filter, view, today, wall.slice(11, 16));
  const counts = useMemo(() => Object.fromEntries(CATEGORIES.map((c) => [c, filterItems(items, c, view, today, wall.slice(11, 16)).length])), [items, view, today, wall]);
  const groups = useMemo(() => {
    const g = new Map<string, Item[]>();
    for (const i of list) g.set(i.date ?? '', [...(g.get(i.date ?? '') ?? []), i]);
    return [...g.entries()];
  }, [list]);
  const open = (i: Item) => sheet.open({ table: i.table, id: i.id });
  const toggle = async (i: Item) => {
    if (i.table === 'assignments') await db.update('assignments', i.id, i.done ? { status: 'todo', completed_at: null } : { status: 'done', completed_at: new Date().toISOString() });
    else if (i.table === 'reminders') await db.update('reminders', i.id, i.done ? { status: 'active', completed_at: null } : { status: 'done', completed_at: new Date().toISOString() });
    else await db.update('events', i.id, { status: i.done ? 'scheduled' : i.cat === 'meeting' ? 'attended' : 'completed' });
    toast(i.done ? 'Reopened' : 'Done');
  };
  return (
    <div>
      <PageHeader title="Tasks & Calendar" subtitle="Assessments, assignments, tasks, meetings, events and reminders" actions={<Button variant="primary" icon={Plus} onClick={() => quick.open(filter === 'all' ? 'task' : filter)}>New</Button>} />
      <div className="flex flex-wrap gap-1.5 mb-3" role="tablist" aria-label="Show">
        {(['all', ...CATEGORIES] as const).map((c) => (
          <button key={c} role="tab" aria-selected={filter === c} onClick={() => setFilter(c)} className={cx('chip border !h-8 !px-2.5', filter === c ? 'bg-accent text-accent-ink border-accent' : 'border-line text-muted hover:bg-hover')}>
            {c !== 'all' && <span aria-hidden style={{ color: filter === c ? undefined : CATEGORY_META[c].color }}>{CATEGORY_META[c].icon}</span>}
            {c === 'all' ? 'All' : CATEGORY_META[c].plural}
            {c !== 'all' && counts[c] > 0 && <span className="tabular opacity-70">{counts[c]}</span>}
          </button>
        ))}
      </div>
      <div className="mb-4 overflow-x-auto"><Segmented size="sm" value={view} onChange={setView} options={VIEWS} /></div>
      {!list.length ? (
        <Empty compact icon={Circle} title={view === 'overdue' ? 'Nothing overdue' : view === 'completed' ? 'Nothing completed yet' : 'Nothing here'} action={<Button size="sm" onClick={() => navigate('tasks', { tab: 'calendar' })}>Open calendar</Button>}>Change the view or add something with New.</Empty>
      ) : (
        <div className="space-y-4" data-testid="agenda">
          {groups.map(([d, its]) => (
            <div key={d}>
              <div className="section-title mb-1.5">{d ? (d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : format(parseISO(d), 'EEEE d MMMM')) : 'No date'}</div>
              <div className="card divide-y divide-line">
                {its.map((i) => {
                  const s = get(i.subject_id);
                  return (
                    <div key={i.key} className="flex items-center gap-3 px-3 py-2.5">
                      <button onClick={() => toggle(i)} aria-label={i.done ? `Reopen ${i.title}` : `Mark ${i.title} done`} className={cx('h-5 w-5 rounded-full border flex items-center justify-center shrink-0', i.done ? 'bg-ok border-ok text-white' : 'border-line hover:border-accent')}>{i.done && <Check size={12} />}</button>
                      <button onClick={() => open(i)} className="flex-1 min-w-0 text-left">
                        <div className={cx('font-medium truncate', (i.done || i.cancelled) && 'line-through text-subtle')}>{i.title}</div>
                        <div className="text-[12px] text-muted flex flex-wrap gap-x-2">
                          <span className="tabular">{i.allDay ? (i.date ? 'All day' : '') : `${i.time}${i.endTime ? '–' + i.endTime : ''}`}</span>
                          {s && <span>{s.name}</span>}
                          {i.cancelled && <span>Cancelled</span>}
                        </div>
                      </button>
                      {(i.cat === 'assessment' || i.cat === 'assignment') && i.classification && i.classification !== 'unclassified' && <Badge tone="muted">{CLASSIFICATION_LABEL[i.classification as 'summative']}</Badge>}
                      <span className="chip border shrink-0" style={{ color: i.color, borderColor: i.color + '55', background: i.color + '12' }} data-category={i.cat}>{CATEGORY_META[i.cat].icon} {CATEGORY_META[i.cat].label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
