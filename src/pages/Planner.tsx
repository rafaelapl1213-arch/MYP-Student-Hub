import { useMemo, useState } from 'react';
import { Wand2, Check, X, AlertTriangle, CalendarClock, Repeat, RefreshCw, Clock, Info, ChevronRight, Plus } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Button, Card, Empty, PageHeader, Segmented, Switch, cx, useDialogs, Badge, SubjectDot } from '../components/ui';
import { useEditors } from '../components/editors';
import { useNav } from '../lib/nav';
import { useYear, useNow, useSettings, useSubjects, useTable } from '../lib/store';
import { db } from '../lib/api';
import { generatePlan, findConflicts, missedSessions, sessionsAfterDeadline, suggestSlot, type PlanResult } from '../../shared/planner';
import { addDays, humanDuration, startOfWeek, wallMinutes, minutesToWall } from '../../shared/dates';
import { expandRecurring } from '../../shared/recurrence';
import { fmtWall, cap } from '../lib/format';

export function Planner() {
  const { wall, today } = useNow();
  const settings = useSettings();
  const assignments = useTable('assignments');
  const exams = useTable('exams');
  const sessions = useTable('study_sessions');
  const events = useTable('events');
  const { get } = useSubjects();
  const ed = useEditors();
  const { navigate } = useNav();
  const { confirm, toast } = useDialogs();
  const [horizon, setHorizon] = useState<'7' | '14' | '21'>('14');
  const [replace, setReplace] = useState(true);
  const [plan, setPlan] = useState<PlanResult | null>(null);
  const [rejected, setRejected] = useState<Set<number>>(new Set());
  const [weekOffset, setWeekOffset] = useState(0);
  const name = (id: string | null) => get(id)?.name ?? '';
  const timeBlocks = useTable('time_blocks');
  const timetables = useTable('timetables');
  const { year } = useYear();
  // 2.1.0: suggestions avoid lessons, exams, meetings/events, busy and personal time blocks, and sleep.
  const avail = { wake: settings.calendar.wake, bed: settings.calendar.bed, blocks: timeBlocks, timetables, schedule: year?.schedule ?? null };

  const run = () => {
    const p = generatePlan({ now: wall, assignments, exams, sessions, events, study: settings.study, horizonDays: +horizon, replaceAuto: replace, subjectName: name, avail });
    setPlan(p);
    setRejected(new Set());
  };
  const apply = async () => {
    if (!plan) return;
    const blocks = plan.blocks.filter((_, i) => !rejected.has(i));
    if (plan.toCancel.length && !(await confirm({ title: 'Replace your previous auto-plan?', message: `${plan.toCancel.length} upcoming session(s) created by the planner will be marked as cancelled (not deleted) and replaced by ${blocks.length} new session(s). Sessions you created yourself are never changed.`, confirmLabel: 'Apply plan' })))
      return;
    for (const s of plan.toCancel) await db.update('study_sessions', s.id, { status: 'cancelled', notes: (s.notes ? s.notes + '\n' : '') + 'Replaced by a newer plan.' });
    await db.createMany('study_sessions', blocks.map((b) => ({ ...b, source: 'planner' as const, status: 'planned' as const })));
    toast(`Added ${blocks.length} study session${blocks.length === 1 ? '' : 's'} to your calendar`);
    setPlan(null);
  };

  const missed = missedSessions(sessions, wall);
  const afterDeadline = sessionsAfterDeadline(sessions, assignments);
  const upcomingTimed = useMemo(() => {
    const end = `${addDays(today, 14)}T00:00`;
    return [
      ...expandRecurring(sessions.filter((s) => s.status === 'planned'), wall, end).map((s) => ({ id: s.id, title: s.title, start: s.start, end: s.end })),
      ...expandRecurring(events.filter((e) => !e.all_day), wall, end).map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end })),
    ];
  }, [sessions, events, wall, today]);
  const conflicts = findConflicts(upcomingTimed);

  const reschedule = async (id: string, deadline?: string) => {
    const s = sessions.find((x) => x.id === id);
    if (!s) return;
    const len = wallMinutes(s.end) - wallMinutes(s.start);
    const slot = suggestSlot({ now: wall, study: settings.study, events, sessions, exams, avail }, len, s.id);
    if (!slot || (deadline && slot.end > deadline)) return toast(deadline ? 'No free study time before the deadline. Add study hours or adjust the estimate.' : 'No free slot in the next two weeks inside your study hours.', 'danger');
    if (await confirm({ title: 'Move this session?', message: `“${s.title}” → ${fmtWall(slot.start)}–${slot.end.slice(11)}. This is the next free time in your study hours.`, confirmLabel: 'Move session' })) {
      await db.update('study_sessions', s.id, { start: slot.start, end: slot.end, status: 'planned' });
      toast('Session rescheduled');
    }
  };

  const weekStart = addDays(startOfWeek(today, settings.appearance.week_starts_monday), weekOffset * 7);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const weekSessions = expandRecurring(sessions.filter((s) => s.status !== 'cancelled'), `${weekStart}T00:00`, `${addDays(weekStart, 7)}T00:00`);
  const plannedWeek = weekSessions.filter((s) => s.status === 'planned').reduce((t, s) => t + wallMinutes(s.end) - wallMinutes(s.start), 0);
  const doneWeek = weekSessions.filter((s) => s.status === 'completed').reduce((t, s) => t + (s.actual_minutes || wallMinutes(s.end) - wallMinutes(s.start)), 0);

  const byDay = (p: PlanResult) => {
    const m = new Map<string, { b: PlanResult['blocks'][number]; i: number }[]>();
    p.blocks.forEach((b, i) => {
      const d = b.start.slice(0, 10);
      m.set(d, [...(m.get(d) ?? []), { b, i }]);
    });
    return [...m.entries()];
  };

  return (
    <div>
      <PageHeader
        title="Study planner"
        subtitle="Builds a realistic plan from your deadlines, estimates, exams and study hours — no AI service needed."
        actions={
          <>
            <Button icon={Repeat} onClick={() => ed.open({ kind: 'session', initial: { recurrence: 'weekly' } })}>Recurring session</Button>
            <Button icon={Plus} onClick={() => ed.open({ kind: 'session', initial: {} })}>Session</Button>
          </>
        }
      />

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-8 space-y-4">
          <Card title="Generate a plan" icon={Wand2}>
            <div className="flex items-center gap-4 flex-wrap">
              <div className="flex items-center gap-2 text-[13px]">
                <span className="text-muted">Plan ahead</span>
                <Segmented size="sm" value={horizon} onChange={setHorizon} options={[{ value: '7', label: '1 week' }, { value: '14', label: '2 weeks' }, { value: '21', label: '3 weeks' }]} />
              </div>
              <label className="flex items-center gap-2 text-[13px] text-muted">
                <Switch checked={replace} onChange={setReplace} /> Replace earlier auto-planned sessions
              </label>
              <Button variant="primary" icon={Wand2} onClick={run} className="ml-auto">Generate plan</Button>
            </div>
            <div className="text-[12px] text-subtle mt-3">
              Study days: {settings.study.days.map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ')} · {settings.study.default_window.start}–{settings.study.default_window.end} · {settings.study.session_minutes}-min blocks · max {humanDuration(settings.study.max_daily_minutes)}/day.{' '}
              <button className="underline" onClick={() => navigate('settings', { tab: 'study' })}>Change</button>
            </div>
          </Card>

          {plan && (
            <Card
              title={`Proposed plan · ${plan.blocks.length - rejected.size} sessions`}
              action={
                <div className="flex gap-2">
                  <Button size="sm" icon={X} variant="ghost" onClick={() => setPlan(null)}>Discard</Button>
                  <Button size="sm" icon={Check} variant="primary" onClick={apply} disabled={plan.blocks.length === rejected.size}>Apply to calendar</Button>
                </div>
              }
            >
              {plan.unscheduled.length > 0 && (
                <div className="rounded-xl border border-warn/30 bg-warn/[0.07] p-3 mb-3">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-warn"><AlertTriangle size={15} /> Not everything fits</div>
                  {plan.unscheduled.map((u) => (
                    <div key={u.ref.id} className="text-[12.5px] mt-1.5"><b>{u.title}</b> — {u.reason}</div>
                  ))}
                </div>
              )}
              {plan.toCancel.length > 0 && <div className="text-[12.5px] text-muted mb-3 flex items-center gap-2"><Info size={14} /> Replaces {plan.toCancel.length} earlier auto-planned session(s) (they will be marked cancelled, not deleted).</div>}
              {plan.blocks.length ? (
                <div className="space-y-3">
                  {byDay(plan).map(([day, items]) => (
                    <div key={day}>
                      <div className="text-[12px] font-semibold text-muted mb-1">{format(parseISO(day), 'EEEE d MMM')} · {humanDuration(items.filter((x) => !rejected.has(x.i)).reduce((t, x) => t + wallMinutes(x.b.end) - wallMinutes(x.b.start), 0))}</div>
                      <div className="space-y-1">
                        {items.map(({ b, i }) => (
                          <div key={i} className={cx('flex items-start gap-3 p-2.5 rounded-lg border border-line', rejected.has(i) && 'opacity-40')}>
                            <span className="w-1 self-stretch rounded-full" style={{ background: get(b.subject_id)?.color ?? 'rgb(var(--accent))' }} />
                            <div className="w-24 text-[12.5px] tabular text-muted shrink-0 pt-0.5">{b.start.slice(11)}–{b.end.slice(11)}</div>
                            <div className="flex-1 min-w-0">
                              <div className="text-[13px] font-medium">{b.title}</div>
                              <div className="text-[12px] text-muted mt-0.5">Why: {b.reason}</div>
                            </div>
                            <Button size="sm" variant="ghost" onClick={() => setRejected((r) => { const n = new Set(r); n.has(i) ? n.delete(i) : n.add(i); return n; })}>{rejected.has(i) ? 'Keep' : 'Skip'}</Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty compact icon={Check} title="Nothing to schedule">All your unfinished work is already covered by planned sessions, or nothing has a due date and estimate.</Empty>
              )}
              {plan.priorities.length > 0 && (
                <details className="mt-4">
                  <summary className="text-[12.5px] font-medium text-muted cursor-pointer">How tasks were prioritised</summary>
                  <div className="text-[12px] text-muted mt-2 space-y-1">
                    <p>Each task's pressure = remaining work ÷ your free study time before its deadline, × priority weight (low 0.8, medium 1, high 1.35, urgent 1.8; overdue ×3). Each day the highest-pressure task gets the next block; at most two blocks per task per day unless the deadline requires more. Any task with less spare time than one block before its deadline is scheduled first (earliest deadline first), so a priority setting never makes another deadline impossible.</p>
                    {plan.priorities.map((p) => (
                      <div key={p.title} className="flex gap-2"><span className="tabular w-12 shrink-0 text-ink">{p.score}</span><span><b className="text-ink">{p.title}</b> — {p.why}</span></div>
                    ))}
                  </div>
                </details>
              )}
            </Card>
          )}

          <Card
            title="Week overview"
            icon={CalendarClock}
            action={
              <div className="flex items-center gap-1">
                <Button size="sm" variant="ghost" onClick={() => setWeekOffset(weekOffset - 1)}>‹</Button>
                <span className="text-[12.5px] text-muted w-36 text-center">{format(parseISO(weekStart), 'd MMM')} – {format(parseISO(addDays(weekStart, 6)), 'd MMM')}</span>
                <Button size="sm" variant="ghost" onClick={() => setWeekOffset(weekOffset + 1)}>›</Button>
              </div>
            }
          >
            <div className="flex gap-4 text-[12.5px] text-muted mb-3">
              <span>Planned: <b className="text-ink">{humanDuration(plannedWeek)}</b></span>
              <span>Completed: <b className="text-ink">{humanDuration(doneWeek)}</b></span>
            </div>
            <div className="grid grid-cols-7 gap-1.5 [&>*]:min-w-0">
              {weekDays.map((d) => {
                const items = weekSessions.filter((s) => s.start.slice(0, 10) === d).sort((a, b) => a.start.localeCompare(b.start));
                return (
                  <div
                    key={d}
                    className={cx('rounded-xl border border-line p-1.5 min-h-[150px]', d === today && 'border-accent/50')}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={async (e) => {
                      const id = e.dataTransfer.getData('text/plain');
                      const s = sessions.find((x) => x.id === id);
                      if (!s) return;
                      if (s.recurrence !== 'none') return toast('Open the repeating session to change the series.', 'info');
                      const dur = wallMinutes(s.end) - wallMinutes(s.start);
                      const start = `${d}T${s.start.slice(11)}`;
                      await db.update('study_sessions', s.id, { start, end: minutesToWall(wallMinutes(start) + dur) });
                      toast(`Moved to ${format(parseISO(d), 'EEE d MMM')}`);
                    }}
                  >
                    <div className={cx('text-[11px] font-semibold px-1 mb-1', d === today ? 'text-accent' : 'text-subtle')}>{format(parseISO(d), 'EEE d')}</div>
                    <div className="space-y-1">
                      {items.map((s) => (
                        <div
                          key={s.id}
                          draggable={s.recurrence === 'none'}
                          onDragStart={(e) => e.dataTransfer.setData('text/plain', s.occurrence_of)}
                          onClick={() => ed.open({ kind: 'session', initial: sessions.find((x) => x.id === s.occurrence_of)! })}
                          className={cx('rounded-md px-1.5 py-1 text-[11px] leading-tight cursor-pointer border-l-2', s.status === 'completed' && 'opacity-60', s.status === 'missed' && 'line-through opacity-50')}
                          style={{ background: (get(s.subject_id)?.color ?? '#6366f1') + '18', borderColor: get(s.subject_id)?.color ?? '#6366f1' }}
                          title={s.reason || s.title}
                        >
                          <div className="tabular text-muted">{s.start.slice(11)}</div>
                          <div className="font-medium truncate">{s.title}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="text-[11.5px] text-subtle mt-2">Drag sessions between days. Open the calendar's week view to change times precisely.</div>
          </Card>
        </div>

        <div className="col-span-4 space-y-4">
          <Card title={`Missed sessions${missed.length ? ' · ' + missed.length : ''}`} icon={Clock}>
            {missed.length ? (
              <div className="space-y-2">
                {missed.slice(0, 8).map((s) => (
                  <div key={s.id} className="rounded-lg border border-line p-2.5">
                    <div className="text-[13px] font-medium">{s.title}</div>
                    <div className="text-[12px] text-muted">{fmtWall(s.start)}</div>
                    <div className="flex gap-1.5 mt-2">
                      <Button size="sm" variant="soft" onClick={() => reschedule(s.id)}>Suggest new time</Button>
                      <Button size="sm" onClick={() => db.update('study_sessions', s.id, { status: 'completed', actual_minutes: wallMinutes(s.end) - wallMinutes(s.start) })}>I did it</Button>
                      <Button size="sm" variant="ghost" onClick={() => db.update('study_sessions', s.id, { status: 'missed' })}>Missed</Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[13px] text-subtle">No missed sessions. Sessions whose time has passed appear here so you can mark them done or reschedule them.</div>
            )}
          </Card>

          {afterDeadline.length > 0 && (
            <Card title="Deadline changes" icon={AlertTriangle}>
              <div className="text-[12.5px] text-muted mb-2">These sessions are now scheduled after their assignment's due date.</div>
              {afterDeadline.map((s) => {
                const a = assignments.find((x) => x.id === s.assignment_id)!;
                return (
                  <div key={s.id} className="rounded-lg border border-warn/30 p-2.5 mb-2">
                    <div className="text-[13px] font-medium">{s.title}</div>
                    <div className="text-[12px] text-muted">{fmtWall(s.start)} · due {a.due_date}{a.due_time ? ' ' + a.due_time : ''}</div>
                    <div className="flex gap-1.5 mt-2">
                      <Button size="sm" variant="soft" onClick={() => reschedule(s.id, `${a.due_date}T${a.due_time ?? '23:59'}`)}>Move before deadline</Button>
                      <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => (setReplace(true), run())}>Re-plan</Button>
                    </div>
                  </div>
                );
              })}
            </Card>
          )}

          <Card title={`Conflicts${conflicts.length ? ' · ' + conflicts.length : ''}`} icon={AlertTriangle}>
            {conflicts.length ? (
              conflicts.slice(0, 6).map(([x, y], i) => (
                <div key={i} className="text-[12.5px] py-1.5 border-b border-line last:border-0">
                  <b>{x.title}</b> overlaps <b>{y.title}</b>
                  <div className="text-muted">{fmtWall(y.start)}</div>
                </div>
              ))
            ) : (
              <div className="text-[13px] text-subtle">No overlapping sessions or events in the next two weeks.</div>
            )}
          </Card>

          <Card title="Workload by subject" icon={ChevronRight}>
            <WorkloadList />
          </Card>
        </div>
      </div>
    </div>
  );
}

function WorkloadList() {
  const assignments = useTable('assignments');
  const { active } = useSubjects();
  const { today } = useNow();
  const rows = active
    .map((s) => {
      const open = assignments.filter((a) => a.subject_id === s.id && !a.archived && a.status !== 'done' && a.due_date && a.due_date <= addDays(today, 14));
      return { s, n: open.length, min: open.reduce((t, a) => t + Math.max(0, a.estimated_minutes - a.actual_minutes), 0) };
    })
    .filter((r) => r.n)
    .sort((a, b) => b.min - a.min);
  if (!rows.length) return <div className="text-[13px] text-subtle">Nothing due in the next 14 days.</div>;
  const max = Math.max(...rows.map((r) => r.min), 1);
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.s.id}>
          <div className="flex justify-between text-[12.5px] mb-1">
            <span className="flex items-center gap-1.5"><SubjectDot color={r.s.color} />{r.s.name}</span>
            <span className="text-muted tabular">{humanDuration(r.min)} · {r.n}</span>
          </div>
          <div className="h-1.5 rounded-full bg-hover"><div className="h-full rounded-full" style={{ width: `${(r.min / max) * 100}%`, background: r.s.color }} /></div>
        </div>
      ))}
    </div>
  );
}
export { Badge, cap };
