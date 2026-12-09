import { useEffect, useMemo, useState } from 'react';
import { Plus, Timer, CalendarRange, Clock, ClipboardCheck, ListTodo, Users, Coffee, BookOpen, Settings2, ChevronRight, Upload, Bell, CheckSquare } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Button, Card, Empty, SubjectDot, cx, Segmented, Badge, Checkbox, Modal } from '../components/ui';
import { AssignmentRow } from '../components/items';
import { useQuickAdd } from '../components/QuickAdd';
import { useNav } from '../lib/nav';
import { useNow, useSettings, useSubjects, useTable, useYear, saveSettings, useSchedule, useSemesterAssessments , useDayEvents } from '../lib/store';
import { api } from '../lib/api';
import { useIsPhone } from '../App';
import { SeasonDayList } from '../components/ExamSeasons';
import { CompanionsWidget } from '../components/Achievements';
import { seasonOn } from '../../shared/examseason';
import { lessonsForDate, currentAndNext, highlightsForDate, HIGHLIGHT_DEFAULTS, type Lesson } from '../../shared/timetable';
import { currentPeriods } from '../../shared/periods';
import { addDays, dueWall, humanDuration, relativeDay, timeToMinutes, wallMinutes } from '../../shared/dates';
import { expandRecurring } from '../../shared/recurrence';
import { predictSubject, SCHOOL_MYP_TABLE } from '../../shared/grading';
import { EVENT_KIND_LABEL, isMeetingKind } from '../../shared/schema';
import { reminderOccurrences, CATEGORY_META } from '../../shared/records';
import { useItemSheet } from '../components/ItemSheet';

const WIDGETS = [
  { id: 'study_week', label: 'Study time this week' },
  { id: 'myp_average', label: 'Current MYP average (estimate)' },
  { id: 'recent_grades', label: 'Recent grades' },
  { id: 'exams', label: 'Upcoming exams' },
];

export function Today() {
  const { today, wall } = useNow();
  const settings = useSettings();
  const { year } = useYear();
  const { navigate } = useNav();
  const quick = useQuickAdd();
  const phone = useIsPhone();
  const { get, active } = useSubjects();
  const tts = useTable('timetables');
  const events = useTable('events');
  const ttEvents = useDayEvents();
  const seasonPeriods = useTable('academic_periods');
  const assignments = useTable('assignments');
  const sessions = useTable('study_sessions');
  const periods = useTable('academic_periods');
  const assessments = useSemesterAssessments();
  const focus = useTable('focus_logs');
  const exams = useTable('exams');
  const reminders = useTable('reminders');
  const sheet = useItemSheet();
  const [mode, setMode] = useState<'today' | 'tomorrow' | 'week'>('today');
  const [customize, setCustomize] = useState(false);
  const date = mode === 'tomorrow' ? addDays(today, 1) : today;

  const schedule = useSchedule();
  const lessons = useMemo(() => lessonsForDate(tts, date, ttEvents, schedule), [tts, date, ttEvents, schedule]);
  const season = seasonOn(seasonPeriods, date);
  const now = date === today ? currentAndNext(lessons, wall.slice(11, 16)) : { current: null, next: lessons.find((l) => l.kind === 'lesson') ?? null, minutesLeft: null };
  const { map: highlights } = useMemo(() => highlightsForDate(lessons, date, assignments, events, { sessions, reminders, exams }), [lessons, date, assignments, events, sessions, reminders, exams]);
  const dayEvents = expandRecurring(events.filter((e) => !['holiday', 'planning_day'].includes(e.kind) && !e.converted_to && e.status !== 'cancelled'), `${date}T00:00`, `${addDays(date, 1)}T00:00`);
  const daySessions = expandRecurring(sessions.filter((s) => s.status === 'planned'), `${date}T00:00`, `${addDays(date, 1)}T00:00`);
  const holiday = events.find((e) => (e.kind === 'holiday' || e.kind === 'planning_day') && e.start.slice(0, 10) <= date && date <= e.end.slice(0, 10));
  const open = (a: (typeof assignments)[number]) => !a.archived && !a.converted_to && !['done', 'graded', 'cancelled', 'excused'].includes(a.status);
  const dayReminders = reminders.filter((r) => !r.converted_to && r.status === 'active').flatMap((r) => reminderOccurrences(r, date, date).map((at) => ({ r, at })));
  const summatives = assignments.filter((a) => open(a) && a.item_type !== 'task' && a.classification === 'summative' && a.due_date && a.due_date >= today && a.due_date <= addDays(today, 21)).sort((a, b) => a.due_date!.localeCompare(b.due_date!));
  const upcoming = assignments.filter((a) => open(a) && (a.classification !== 'summative' || a.item_type === 'task') && a.due_date && a.due_date >= today && a.due_date <= addDays(today, 7)).sort((a, b) => dueWall(a.due_date!, a.due_time).localeCompare(dueWall(b.due_date!, b.due_time)));
  const overdue = assignments.filter((a) => open(a) && a.due_date && dueWall(a.due_date, a.due_time) < wall);
  const nextDeadline = assignments.filter((a) => open(a) && a.due_date && dueWall(a.due_date, a.due_time) >= wall).sort((a, b) => dueWall(a.due_date!, a.due_time).localeCompare(dueWall(b.due_date!, b.due_time)))[0];
  const studySlots = lessons.filter((l) => l.kind === 'free' || l.kind === 'study');
  const cur = currentPeriods(periods, today);
  const widgets = settings.nav.dashboard_widgets;
  const greet = +wall.slice(11, 13) < 12 ? 'Good morning' : +wall.slice(11, 13) < 18 ? 'Good afternoon' : 'Good evening';

  const timeline = useMemo(() => {
    const items: { start: string; end: string | null; node: JSX.Element; key: string }[] = [];
    for (const l of lessons) items.push({ key: l.slot, start: l.start ?? '00:00', end: l.end, node: <LessonRow l={l} hl={highlights.get(l.slot) ?? []} now={date === today && now.current?.slot === l.slot} /> });
    for (const e of dayEvents) {
      const meeting = isMeetingKind(e.kind);
      items.push({ key: e.id + e.start, start: e.all_day ? '00:00' : e.start.slice(11), end: e.all_day ? null : e.end.slice(11), node: <SimpleRow icon={meeting ? Users : CalendarRange} color={HIGHLIGHT_DEFAULTS[meeting ? 'meeting' : 'event'].color} title={e.title} sub={`${e.all_day ? 'All day' : `${e.start.slice(11)}–${e.end.slice(11)}`} · ${meeting ? 'Meeting' : EVENT_KIND_LABEL[e.kind] ?? 'Event'}${e.location ? ' · ' + e.location : ''}`} onClick={() => sheet.open({ table: 'events', id: e.occurrence_of ?? e.id })} /> });
    }
    for (const s of daySessions) items.push({ key: s.id, start: s.start.slice(11), end: s.end.slice(11), node: <SimpleRow icon={Timer} color={HIGHLIGHT_DEFAULTS.session.color} title={s.title} sub={`${s.start.slice(11)}–${s.end.slice(11)} · planned study`} onClick={() => navigate('tasks', { tab: 'planner' })} /> });
    for (const { r, at } of dayReminders) items.push({ key: r.id + at, start: at.slice(11, 16), end: null, node: <SimpleRow icon={Bell} color={HIGHLIGHT_DEFAULTS.reminder.color} title={r.title} sub={`${at.slice(11, 16)} · Reminder`} onClick={() => sheet.open({ table: 'reminders', id: r.id })} /> });
    for (const a of assignments.filter((x) => open(x) && x.item_type === 'task' && x.due_date === date && x.due_time)) items.push({ key: a.id, start: a.due_time!, end: null, node: <SimpleRow icon={CheckSquare} color={CATEGORY_META.task.color} title={a.title} sub={`${a.due_time} · Task`} onClick={() => sheet.open({ table: 'assignments', id: a.id })} /> });
    return items.sort((a, b) => a.start.localeCompare(b.start));
  }, [lessons, dayEvents, daySessions, dayReminders, highlights, assignments]);

  const studyWeek = focus.filter((f) => f.kind === 'focus' && f.started_at.slice(0, 10) >= addDays(today, -6)).reduce((t, f) => t + f.focus_minutes, 0);
  const avg = (() => {
    const g = active.map((s) => predictSubject(assessments, s, { method: settings.grading.prediction, includeUnclassified: settings.grading.include_unclassified, includeFormativeSupport: settings.grading.include_formative_support }, settings.grading.myp_table ?? SCHOOL_MYP_TABLE).conversion.myp).filter((x): x is number => x !== null);
    return g.length ? (g.reduce((a, b) => a + b, 0) / g.length).toFixed(1) : null;
  })();

  return (
    <div data-page="today">
      <ConnectNudge />
      <CommunityNotice />
      <div className="flex items-end justify-between gap-3 mb-5 flex-wrap">
        <div>
          <div className="text-[13px] text-muted flex items-center gap-2 flex-wrap">
            {format(parseISO(today), 'EEEE d MMMM')}
            {cur.map((p) => <Badge key={p.id} tone={p.kind === 'exam_season' ? 'danger' : 'accent'}>{p.name}</Badge>)}
            {!year && <Badge tone="warn">No active academic year</Badge>}
          </div>
          <h1 className="text-[26px] font-semibold tracking-tight mt-0.5">{greet}{settings.profile.name ? `, ${settings.profile.name}` : ''}</h1>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Segmented size="sm" value={mode} onChange={setMode} options={[{ value: 'today', label: 'Today' }, { value: 'tomorrow', label: 'Tomorrow' }, { value: 'week', label: 'Week' }]} />
          <Button icon={Timer} onClick={() => navigate('study')}>Start study timer</Button>
          {!phone && <Button icon={Plus} variant="primary" onClick={() => quick.open()}>Quick Add</Button>}
        </div>
      </div>

      {mode === 'week' ? (
        <WeekList />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-4">
            {date === today && (now.current || now.next) && (
              <div className="grid grid-cols-2 gap-3">
                <NowCard label="Now" l={now.current} extra={now.minutesLeft !== null ? `${now.minutesLeft} min left` : undefined} />
                <NowCard label="Next" l={now.next} extra={now.next?.start ? `at ${now.next.start}` : undefined} />
              </div>
            )}
            <Card title={date === today ? 'Today' : 'Tomorrow'} icon={CalendarRange} action={<Button size="sm" variant="ghost" onClick={() => navigate('timetable')}>Timetable <ChevronRight size={13} /></Button>}>
              {holiday && <div className="text-[13px] text-muted py-2">{holiday.title} — no lessons.</div>}
              {season && <div className="mb-2" data-testid="today-season"><div className="section-title mb-1">{season.name}{(season.display_mode ?? 'replace') === 'replace' ? ' — exam schedule' : ''}</div><SeasonDayList season={season} date={date} /></div>}
              {timeline.length ? (
                <div className="space-y-1">{timeline.map((t) => <div key={t.key}>{t.node}</div>)}</div>
              ) : holiday || season ? null : tts.length ? (
                <div className="text-[13px] text-muted py-2">No lessons on this day.</div>
              ) : (
                <Empty compact icon={Upload} title="Add your school timetable" action={<Button size="sm" variant="primary" onClick={() => navigate('timetable', { import: '1' })}>Import timetable</Button>}>Upload a PDF, screenshot or spreadsheet and the app rebuilds it for you.</Empty>
              )}
            </Card>
            {studySlots.length > 0 && (
              <Card title="Free & study periods" icon={Coffee}>
                <div className="flex flex-wrap gap-2">
                  {studySlots.map((l) => (
                    <button key={l.slot} onClick={() => navigate('study')} className="chip !h-8 border border-line hover:bg-hover" style={{ borderLeft: `3px solid ${HIGHLIGHT_DEFAULTS[l.kind === 'study' ? 'study' : 'free'].color}` }}>
                      {l.rowLabel} · {l.start}–{l.end} · {l.kind === 'study' ? 'Study' : 'Free'}
                    </button>
                  ))}
                </div>
              </Card>
            )}
            {/* 2.2.1: the companion panel fills the space below the day's timetable. */}
            <CompanionsWidget />
          </div>
          <div className="lg:col-span-5 space-y-4">
            {nextDeadline && (
              <button onClick={() => navigate('task', { id: nextDeadline.id })} className="card w-full text-left px-4 py-3 hover:shadow-pop transition-shadow">
                <div className="text-[12px] text-muted flex items-center gap-1.5"><Clock size={13} /> Next deadline</div>
                <div className="font-semibold text-[15px] mt-0.5">{nextDeadline.title}</div>
                <div className="text-[12.5px] text-muted">{get(nextDeadline.subject_id)?.name ?? ''} · {relativeDay(nextDeadline.due_date!, today)}{nextDeadline.due_time ? ` at ${nextDeadline.due_time}` : ''}</div>
              </button>
            )}
            <Card title="Summative assessments" icon={ClipboardCheck} action={<Button size="sm" variant="ghost" icon={Plus} onClick={() => quick.open('assessment')}>Add</Button>}>
              {summatives.length ? <div className="-mx-1">{summatives.slice(0, 6).map((a) => <AssignmentRow key={a.id} a={a} />)}</div> : <div className="text-[13px] text-subtle">None in the next three weeks.</div>}
            </Card>
            <Card title="To do" icon={ListTodo} action={<><Button size="sm" variant="ghost" icon={Plus} onClick={() => quick.open('task')}>Task</Button><Button size="sm" variant="ghost" onClick={() => navigate('tasks')}>All <ChevronRight size={13} /></Button></>}>
              {overdue.length > 0 && <div className="mb-1"><div className="section-title text-danger px-2 pb-1">Overdue</div>{overdue.slice(0, 3).map((a) => <AssignmentRow key={a.id} a={a} />)}</div>}
              {upcoming.length ? <div className="-mx-1">{upcoming.slice(0, 6).map((a) => <AssignmentRow key={a.id} a={a} />)}</div> : !overdue.length && <div className="text-[13px] text-subtle">Nothing due this week.</div>}
            </Card>
            {widgets.includes('study_week') && <Card title="Study time this week"><div className="text-[24px] font-semibold tabular">{humanDuration(studyWeek)}</div></Card>}
            {widgets.includes('myp_average') && <Card title="Current MYP average"><div className="text-[24px] font-semibold tabular">{avg ?? '–'}</div><div className="text-[11.5px] text-subtle">Estimate from your recorded summative evidence — not an official grade.</div></Card>}
            {widgets.includes('recent_grades') && (
              <Card title="Recent grades">
                {assessments.filter((a) => a.source === 'assessment').sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5).map((a) => (
                  <div key={a.id} className="flex items-center gap-2 text-[13px] py-1"><SubjectDot color={get(a.subject_id)?.color} /><span className="flex-1 truncate">{a.title}</span><span className="text-muted">{a.date}</span></div>
                ))}
              </Card>
            )}
            {widgets.includes('exams') && (
              <Card title="Upcoming exams">
                {exams.filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4).map((e) => <div key={e.id} className="text-[13px] py-1 flex justify-between"><span>{e.title}</span><span className="text-muted">{relativeDay(e.date, today)}</span></div>)}
              </Card>
            )}
            <button className="text-[12px] text-subtle hover:text-muted flex items-center gap-1" onClick={() => setCustomize(true)}><Settings2 size={12} /> Customize optional widgets</button>
          </div>
        </div>
      )}
      <Modal open={customize} onClose={() => setCustomize(false)} title="Optional widgets" width={420} footer={<Button onClick={() => setCustomize(false)}>Done</Button>}>
        <p className="text-[13px] text-muted mb-3">Keep Today focused: widgets are off unless you turn them on.</p>
        <div className="space-y-2">{WIDGETS.map((w) => <Checkbox key={w.id} checked={widgets.includes(w.id)} onChange={(v) => saveSettings({ nav: { dashboard_widgets: v ? [...widgets, w.id] : widgets.filter((x) => x !== w.id) } })} label={w.label} />)}</div>
      </Modal>
    </div>
  );
}

function NowCard({ label, l, extra }: { label: string; l: Lesson | null; extra?: string }) {
  const { get } = useSubjects();
  const s = get(l?.subject_id);
  return (
    <div className="card px-4 py-3" style={s ? { borderLeft: `3px solid ${s.color}` } : undefined}>
      <div className="text-[11.5px] text-muted uppercase tracking-wider font-semibold">{label}</div>
      {l ? (
        <>
          <div className="font-semibold text-[15px] mt-0.5 truncate">{l.label || (l.kind === 'free' ? 'Free period' : l.rowLabel)}</div>
          <div className="text-[12.5px] text-muted truncate">{[l.room && `Room ${l.room}`, l.teacher, extra].filter(Boolean).join(' · ')}</div>
        </>
      ) : (
        <div className="text-[13px] text-subtle mt-1">Nothing scheduled</div>
      )}
    </div>
  );
}

function LessonRow({ l, hl, now }: { l: Lesson; hl: { kind: string; title: string; ref: { id: string; type: string } }[]; now: boolean }) {
  const { get } = useSubjects();
  const { navigate } = useNav();
  const s = get(l.subject_id);
  const kind = l.kind === 'break' || l.kind === 'lunch' ? 'break' : l.kind === 'free' ? 'free' : l.kind === 'study' ? 'study' : 'lesson';
  const subjectColors = useSettings().appearance.timetable_subject_colors;
  const color = hl.length ? HIGHLIGHT_DEFAULTS[hl[0].kind as 'summative'].color : kind === 'lesson' && subjectColors && s?.color ? s.color : HIGHLIGHT_DEFAULTS[kind].color;
  return (
    <div className={cx('flex items-start gap-3 px-2 py-2 rounded-lg', now && 'bg-accent-soft/50', (kind === 'break') && 'opacity-60')}>
      <div className="w-[86px] shrink-0 text-[12px] tabular text-muted pt-0.5">{l.start ?? ''}{l.end ? `–${l.end}` : ''}</div>
      <span className="w-1 self-stretch rounded-full" style={{ background: color }} />
      <div className="flex-1 min-w-0">
        <div className="text-[13.5px] font-medium truncate">{l.label || (kind === 'free' ? 'Free period' : l.rowLabel)} <span className="text-subtle font-normal text-[12px]">{l.rowLabel}</span></div>
        {(l.room || l.teacher) && <div className="text-[12px] text-muted truncate">{[l.room && `Room ${l.room}`, l.teacher].filter(Boolean).join(' · ')}</div>}
        {hl.map((h, i) => (
          <button key={i} onClick={() => navigate(h.ref.type === 'assignment' ? 'task' : 'tasks', h.ref.type === 'assignment' ? { id: h.ref.id } : { tab: 'calendar' })} title={(h as any).time ? `${(h as any).time}${(h as any).end ? '–' + (h as any).end : ''}` : undefined} className="mt-1 mr-1 chip !h-6 text-[11.5px]" style={{ background: HIGHLIGHT_DEFAULTS[h.kind as 'summative'].color + '1c', color: HIGHLIGHT_DEFAULTS[h.kind as 'summative'].color }}>
            {HIGHLIGHT_DEFAULTS[h.kind as 'summative'].icon} {HIGHLIGHT_DEFAULTS[h.kind as 'summative'].label}: {h.title}
          </button>
        ))}
      </div>
      {s && <span className="text-[11.5px] text-subtle hidden sm:block">{s.name}</span>}
    </div>
  );
}

function SimpleRow({ icon: I, color, title, sub, onClick }: { icon: any; color: string; title: string; sub: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="w-full text-left flex items-start gap-3 px-2 py-2 rounded-lg hover:bg-hover">
      <div className="w-[86px] shrink-0 text-[12px] tabular text-muted pt-0.5">{sub.split(' · ')[0]}</div>
      <span className="w-1 self-stretch rounded-full" style={{ background: color }} />
      <div className="flex-1 min-w-0">
        <div className="text-[13.5px] font-medium flex items-center gap-1.5"><I size={13} style={{ color }} />{title}</div>
        <div className="text-[12px] text-muted">{sub.split(' · ').slice(1).join(' · ')}</div>
      </div>
    </button>
  );
}

function WeekList() {
  const { today } = useNow();
  const tts = useTable('timetables');
  const events = useTable('events');
  const ttEvents = useDayEvents();
  const assignments = useTable('assignments');
  const schedule = useSchedule();
  const { get } = useSubjects();
  const { navigate } = useNav();
  return (
    <div className="space-y-3">
      {Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((d) => {
        const lessons = lessonsForDate(tts, d, ttEvents, schedule).filter((l) => l.kind === 'lesson');
        const due = assignments.filter((a) => !a.archived && a.due_date === d && a.status !== 'done');
        const ev = expandRecurring(events, `${d}T00:00`, `${addDays(d, 1)}T00:00`);
        return (
          <div key={d} className="card px-4 py-3">
            <div className="flex items-baseline justify-between"><div className="font-semibold text-[14px]">{format(parseISO(d), 'EEEE d MMM')}</div><div className="text-[12px] text-muted">{lessons.length} lessons</div></div>
            {(due.length > 0 || ev.length > 0) ? (
              <div className="mt-2 space-y-1">
                {due.map((a) => (
                  <button key={a.id} onClick={() => navigate('task', { id: a.id })} className="w-full text-left text-[13px] flex items-center gap-2 hover:text-accent">
                    <SubjectDot color={get(a.subject_id)?.color} /><span className="flex-1 truncate">{a.title}</span>
                    <Badge tone={a.classification === 'summative' ? 'danger' : a.classification === 'formative' ? 'warn' : 'muted'}>{a.classification === 'summative' ? 'Summative' : a.classification === 'formative' ? 'Formative' : 'Due'}</Badge>
                  </button>
                ))}
                {ev.map((e) => <div key={e.id} className="text-[13px] text-muted flex items-center gap-2"><Users size={12} /> {e.all_day ? '' : e.start.slice(11) + ' '}{e.title}</div>)}
              </div>
            ) : (
              <div className="text-[12.5px] text-subtle mt-1">Nothing due.</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
export { BookOpen, api, wallMinutes, timeToMinutes };

/** Existing students are never forced into an account: a dismissible hint, shown only when this copy has a cloud and this device isn't linked. */
function ConnectNudge() {
  const { navigate } = useNav();
  const [st, setSt] = useState<any>(null);
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem('myp.connectNudge') === 'hidden';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!hidden) api.cloud.status().then(setSt).catch(() => {});
  }, [hidden]);
  if (hidden || !st?.configured || st.linkedUserId) return null;
  return (
    <div className="mb-4 rounded-xl border border-accent/30 bg-accent-soft px-3.5 py-2.5 flex items-center gap-3 flex-wrap text-[13px]" data-testid="connect-nudge">
      <span className="flex-1 min-w-[200px]">Use Student Hub on your iPhone too: connect this workspace to an account. You’ll see exactly what will be uploaded first.</span>
      <Button size="sm" variant="primary" onClick={() => navigate('account')}>Connect</Button>
      <button className="text-[12px] text-subtle hover:text-fg" onClick={() => { try { localStorage.setItem('myp.connectNudge', 'hidden'); } catch { /* per-device hint only */ } setHidden(true); }}>Not now</button>
    </div>
  );
}

/** One-time notice for accounts that existed before 2.2.2 and were added to the Community automatically. */
function CommunityNotice() {
  const settings = useSettings();
  const { navigate } = useNav();
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    if (settings.community.notice_seen) return;
    void api.cloud.status().then((s: any) => setSignedIn(!!s?.user?.confirmed)).catch(() => {});
  }, [settings.community.notice_seen]);
  if (settings.community.notice_seen || !signedIn) return null;
  const done = () => saveSettings({ community: { notice_seen: true } });
  return (
    <div role="status" data-testid="community-notice" className="mb-4 rounded-xl border border-accent/40 bg-accent/10 px-4 py-3 text-[13px]">
      <div className="font-medium mb-1">New: Student Hub Community</div>
      <p className="text-muted">Every confirmed account appears in the member list with a generated username. Study hours, Atlas and achievements are private by default. You can choose to share them in Community Privacy. Your email, grades, GPA, reports and records are never shown, and Nova (which reflects grades) appears only if you turn it on.</p>
      <div className="flex flex-wrap gap-2 mt-2">
        <Button size="sm" variant="primary" onClick={() => (done(), navigate('community'))}>Review privacy</Button>
        <Button size="sm" variant="ghost" onClick={done}>Got it</Button>
      </div>
    </div>
  );
}
