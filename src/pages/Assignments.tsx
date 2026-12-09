import { useMemo, useState } from 'react';
import { Plus, List, Columns3, CalendarDays, Search, ListTodo, Archive } from 'lucide-react';
import { Button, Empty, Input, PageHeader, Segmented, Select, SubjectDot, cx, Badge, useDialogs } from '../components/ui';
import { AssignmentRow, PRIORITY_COLOR } from '../components/items';
import { useEditors } from '../components/editors';
import { useQuickAdd } from '../components/QuickAdd';
import { useNav } from '../lib/nav';
import { useNow, useSubjects, useTable } from '../lib/store';
import { db } from '../lib/api';
import { STATUSES, ASSIGNMENT_TYPES, PRIORITIES, type Assignment } from '../../shared/schema';
import { cap, dueLabel, dueTone } from '../lib/format';
import { isOverdue } from '../../shared/insights';
import { MonthGrid } from './Calendar';
import { filterAssignments, sortAssignments } from '../../shared/filters';

export function Assignments() {
  const { route, navigate } = useNav();
  const all = useTable('assignments');
  const { active, get } = useSubjects();
  const { wall, today } = useNow();
  const ed = useEditors();
  const quick = useQuickAdd();
  const { toast } = useDialogs();
  const [view, setView] = useState<'list' | 'board' | 'calendar'>((route.params.view as any) ?? 'list');
  const [f, setF] = useState({ q: '', subject: route.params.subject ?? '', status: 'open', type: '', priority: '', archived: false, overdueOnly: route.params.filter === 'overdue' });
  const [cls, setCls] = useState(route.params.classification ?? '');
  const [sort, setSort] = useState('due');
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropCol, setDropCol] = useState<string | null>(null);

  const list = useMemo(() => sortAssignments(filterAssignments(all, view === 'board' && f.status === 'open' ? { ...f, status: '' } : f, wall), sort).filter((a) => !cls || a.classification === cls), [all, f, sort, wall, view, cls]);

  const groups = useMemo(() => {
    if (view !== 'list' || sort !== 'due') return null;
    const g: { label: string; items: Assignment[]; tone?: string }[] = [
      { label: 'Overdue', items: [], tone: 'danger' },
      { label: 'Today', items: [] },
      { label: 'Next 7 days', items: [] },
      { label: 'Later', items: [] },
      { label: 'No due date', items: [] },
      { label: 'Completed', items: [] },
    ];
    for (const a of list) {
      if (a.status === 'done') g[5].items.push(a);
      else if (!a.due_date) g[4].items.push(a);
      else if (isOverdue(a, wall)) g[0].items.push(a);
      else if (a.due_date === today) g[1].items.push(a);
      else if (a.due_date <= addDaysLocal(today, 7)) g[2].items.push(a);
      else g[3].items.push(a);
    }
    return g.filter((x) => x.items.length);
  }, [list, view, sort, wall, today]);

  const moveTo = async (id: string, status: string) => {
    const a = all.find((x) => x.id === id);
    if (!a || a.status === status) return;
    await db.update('assignments', id, { status: status as any, completed_at: status === 'done' ? new Date().toISOString() : null });
    toast(`Moved to ${cap(status)}`);
  };

  return (
    <div>
      <PageHeader
        title="Tasks"
        subtitle={`${all.filter((a) => !a.archived && a.status !== 'done').length} open · ${all.filter((a) => isOverdue(a, wall)).length} overdue`}
        actions={
          <>
            <Segmented value={view} onChange={setView} options={[{ value: 'list', label: 'List', icon: List }, { value: 'board', label: 'Board', icon: Columns3 }, { value: 'calendar', label: 'Calendar', icon: CalendarDays }]} />
            <Button variant="primary" icon={Plus} onClick={() => quick.open('assignment', { subject_id: f.subject || null })}>
              New
            </Button>
          </>
        }
      />
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <div className="relative w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
          <Input className="!pl-8" placeholder="Search assignments" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} aria-label="Search assignments" />
        </div>
        <Select className="!w-44" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} aria-label="Filter by subject">
          <option value="">All subjects</option>
          {active.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        {view !== 'board' && (
          <Select className="!w-36" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Filter by status">
            <option value="open">Open</option>
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {cap(s)}
              </option>
            ))}
          </Select>
        )}
        <Select className="!w-44" value={cls} onChange={(e) => setCls(e.target.value)} aria-label="Filter by classification">
          <option value="">All classifications</option>
          <option value="summative">Summative</option>
          <option value="formative">Formative</option>
          <option value="learning">Learning experiences</option>
          <option value="unclassified">Unclassified (review)</option>
        </Select>
        <Select className="!w-36" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} aria-label="Filter by type">
          <option value="">All types</option>
          {ASSIGNMENT_TYPES.map((s) => (
            <option key={s} value={s}>
              {cap(s)}
            </option>
          ))}
        </Select>
        <Select className="!w-36" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} aria-label="Filter by priority">
          <option value="">Any priority</option>
          {PRIORITIES.map((s) => (
            <option key={s} value={s}>
              {cap(s)}
            </option>
          ))}
        </Select>
        {view === 'list' && (
          <Select className="!w-36" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
            <option value="due">Sort: due date</option>
            <option value="priority">Sort: priority</option>
            <option value="subject">Sort: subject</option>
            <option value="title">Sort: title</option>
            <option value="created">Sort: newest</option>
          </Select>
        )}
        <Button size="sm" variant={f.overdueOnly ? 'soft' : 'ghost'} onClick={() => setF({ ...f, overdueOnly: !f.overdueOnly })}>
          Overdue only
        </Button>
        <Button size="sm" icon={Archive} variant={f.archived ? 'soft' : 'ghost'} onClick={() => setF({ ...f, archived: !f.archived })}>
          Archived
        </Button>
      </div>

      {view === 'list' &&
        (list.length ? (
          <div className="card p-1.5">
            {groups
              ? groups.map((g) => (
                  <div key={g.label} className="mb-1">
                    <div className={cx('section-title px-3 pt-2.5 pb-1', g.tone === 'danger' && 'text-danger')}>
                      {g.label} <span className="text-subtle font-normal">· {g.items.length}</span>
                    </div>
                    {g.items.map((a) => (
                      <AssignmentRow key={a.id} a={a} />
                    ))}
                  </div>
                ))
              : list.map((a) => <AssignmentRow key={a.id} a={a} />)}
          </div>
        ) : (
          <div className="card">
            <Empty icon={ListTodo} title={all.length ? 'No assignments match these filters' : 'No assignments yet'} action={<Button variant="primary" icon={Plus} onClick={() => ed.open({ kind: 'assignment', initial: {} })}>New assignment</Button>}>
              {all.length ? 'Try clearing the search or filters.' : 'Add homework, projects and assessments to track deadlines and get reminders.'}
            </Empty>
          </div>
        ))}

      {view === 'board' && (
        <div className="grid grid-cols-4 gap-3">
          {STATUSES.map((st) => {
            const items = list.filter((a) => a.status === st);
            return (
              <div
                key={st}
                onDragOver={(e) => (e.preventDefault(), setDropCol(st))}
                onDragLeave={() => setDropCol(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData('text/plain');
                  setDropCol(null);
                  if (id) moveTo(id, st);
                }}
                className={cx('rounded-xl bg-hover/60 border border-line p-2 min-h-[420px] transition-colors', dropCol === st && 'border-accent bg-accent-soft/50')}
                aria-label={`${cap(st)} column`}
              >
                <div className="flex items-center justify-between px-1.5 py-1 mb-1">
                  <span className="text-[12.5px] font-semibold">{cap(st)}</span>
                  <span className="text-[12px] text-subtle tabular">{items.length}</span>
                </div>
                <div className="space-y-2">
                  {items.map((a) => {
                    const s = get(a.subject_id);
                    const tone = dueTone(a.due_date, today, a.status === 'done');
                    return (
                      <div
                        key={a.id}
                        draggable
                        onDragStart={(e) => (e.dataTransfer.setData('text/plain', a.id), setDragId(a.id))}
                        onDragEnd={() => setDragId(null)}
                        onClick={() => navigate('assignment', { id: a.id })}
                        className={cx('card p-3 cursor-grab active:cursor-grabbing hover:shadow-pop transition-shadow', dragId === a.id && 'opacity-50')}
                      >
                        <div className="flex items-center gap-1.5 text-[11.5px] text-muted mb-1">
                          {s && <SubjectDot color={s.color} size={7} />}
                          <span className="truncate">{s?.name ?? 'No subject'}</span>
                          <span className="ml-auto h-1.5 w-1.5 rounded-full" style={{ background: PRIORITY_COLOR[a.priority] }} />
                        </div>
                        <div className={cx('text-[13px] font-medium leading-snug', a.status === 'done' && 'line-through text-subtle')}>{a.title}</div>
                        <div className="flex items-center justify-between mt-2">
                          <Badge tone={tone === 'danger' ? 'danger' : tone === 'warn' ? 'warn' : 'muted'}>{dueLabel(a.due_date, a.due_time, today)}</Badge>
                          {a.subtasks.length > 0 && <span className="text-[11.5px] text-subtle tabular">{a.subtasks.filter((x) => x.done).length}/{a.subtasks.length}</span>}
                        </div>
                        <div className="sr-only">
                          <label>
                            Move to
                            <select value={a.status} onClick={(e) => e.stopPropagation()} onChange={(e) => moveTo(a.id, e.target.value)}>
                              {STATUSES.map((x) => (
                                <option key={x} value={x}>{cap(x)}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {view === 'calendar' && (
        <MonthGrid
          renderDay={(day) =>
            list
              .filter((a) => a.due_date === day)
              .map((a) => (
                <div
                  key={a.id}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', 'a:' + a.id)}
                  onClick={(e) => (e.stopPropagation(), navigate('assignment', { id: a.id }))}
                  className={cx('text-[11px] px-1.5 py-0.5 rounded truncate cursor-pointer bg-hover hover:bg-accent-soft', a.status === 'done' && 'line-through text-subtle')}
                  style={{ borderLeft: `2px solid ${get(a.subject_id)?.color ?? 'rgb(var(--subtle))'}` }}
                  title={a.title}
                >
                  {a.title}
                </div>
              ))
          }
          onDropDay={async (day, data) => {
            if (data.startsWith('a:')) {
              await db.update('assignments', data.slice(2), { due_date: day });
              toast(`Due date moved to ${day}`);
            }
          }}
          onClickDay={(day) => ed.open({ kind: 'assignment', initial: { due_date: day } })}
        />
      )}
    </div>
  );
}
function addDaysLocal(d: string, n: number) {
  const dt = new Date(d + 'T00:00:00Z');
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
