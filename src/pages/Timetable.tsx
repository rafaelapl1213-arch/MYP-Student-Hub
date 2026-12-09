import { useEffect, useMemo, useRef, useState } from 'react';
import { AskAi } from '../components/AskAi';
import { Upload, Pencil, Eye, LayoutGrid, CalendarDays, ZoomIn, ZoomOut, Plus, Trash2, Check, AlertTriangle, Timer as TimerIcon, ClipboardCheck, ListTodo, Settings2, Loader2, Repeat, Users, Bell, CheckSquare, ChevronLeft, ChevronRight, FileSearch } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Button, Card, Empty, Field, Input, Modal, PageHeader, Segmented, Select, SubjectDot, cx, useDialogs, Badge, Checkbox, IconButton } from '../components/ui';
import { useQuickAdd } from '../components/QuickAdd';
import { useNav } from '../lib/nav';
import { useNow, useSubjects, useTable, useYear, useAllTable, useSettings , useDayEvents } from '../lib/store';
import { api, db } from '../lib/api';
import { lessonsForDate, lessonsInColumn, examReplacesLessons, columnInfo, isNoSchoolDay, splitBothWeeks, highlightsForDate, columnForDate, timetableForDate, weekLetterFor, isSchoolWeek, pausedWeek, HIGHLIGHT_DEFAULTS, slotKey, type Lesson, type Highlight } from '../../shared/timetable';
import { collectItems, type Item } from '../../shared/records';
import { matchSubject, type TimetableDraft } from '../../shared/import/parse';
import { importTimetable, b64ToBytes, type LoadedDoc } from '../lib/docimport';
import { addDays, startOfWeek, uid, minutesToWall, wallMinutes } from '../../shared/dates';
import { weekScheduleSchema, type Timetable as TT, type TimetableCell, type WeekSchedule } from '../../shared/schema';
import { useIsPhone } from '../App';
import { ExamSeasonImport, SeasonList, SeasonDayList } from '../components/ExamSeasons';
import { seasonOn } from '../../shared/examseason';
import type { AcademicPeriod } from '../../shared/schema';

/** Regular timetable for a week tag (or untagged), preferring the one valid on `date`. */
function regularFor(tts: TT[], week: 'A' | 'B' | null, date: string) {
  const c = tts.filter((t) => t.kind === 'regular' && t.active && (t.week ?? null) === week);
  const valid = c.filter((t) => (!t.valid_from || t.valid_from <= date) && (!t.valid_to || date <= t.valid_to));
  return (valid.length ? valid : c).sort((a, b) => (b.valid_from ?? '').localeCompare(a.valid_from ?? '') || b.updated_at.localeCompare(a.updated_at))[0] ?? null;
}

/** Nearest Monday (this week first, then forward, then back) whose rotation letter is `w`. */
function nearestWeekOf(schedule: WeekSchedule | null, w: 'A' | 'B', from: string, events: any[]) {
  for (let i = 0; i < 10; i++) for (const k of i ? [i, -i] : [0]) { const m = addDays(from, k * 7); if (weekLetterFor(schedule, m, events) === w) return m; }
  return from;
}

export function Timetable() {
  const { route, navigate } = useNav();
  const tts = useTable('timetables');
  const events = useTable('events');
  const dayEvents = useDayEvents();
  const { today } = useNow();
  const phone = useIsPhone();
  const { readOnly, year } = useYear();
  const { toast } = useDialogs();
  const schedule = year?.schedule ?? null;
  const ab = schedule?.mode === 'ab';
  const thisMonday = startOfWeek(today, true);
  const thisWeek = weekLetterFor(schedule, today, dayEvents);
  // The week on screen. Browsing never changes which week the school is in; it always opens on the current week.
  const [monday, setMonday] = useState(() => (ab && (route.params.week === 'A' || route.params.week === 'B') ? nearestWeekOf(schedule, route.params.week, thisMonday, dayEvents) : thisMonday));
  const shownWeek = ab ? weekLetterFor(schedule, monday, dayEvents) : null;
  // A week entirely inside an exam season that interrupts the rotation is neither Week A nor Week B.
  const rotationPaused = ab && pausedWeek(monday, dayEvents);
  // The timetable used that week (exam/special timetables in force win), else the regular one for the week letter.
  const inForce = [0, 1, 2, 3, 4].map((i) => timetableForDate(tts, addDays(monday, i), schedule, dayEvents)).find(Boolean) ?? null;
  const regular = regularFor(tts, shownWeek, monday);
  const fallback = ab && !regular ? regularFor(tts, null, monday) : null;
  const tt = inForce ?? regular ?? fallback ?? (ab ? null : tts.find((t) => t.active && t.kind === 'regular') ?? null);
  const [view, setView] = useState<'interactive' | 'day' | 'original'>(phone ? 'day' : 'interactive');
  const [importing, setImporting] = useState<false | 'setup' | 'A' | 'B' | 'every'>(route.params.import === '1' && !readOnly ? (tts.length ? (ab ? shownWeek ?? 'A' : 'every') : 'setup') : false);
  const [editing, setEditing] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [seasonEdit, setSeasonEdit] = useState<null | { season: AcademicPeriod | null; startAt: 'upload' | 'review' }>(route.params.examImport === '1' && !readOnly ? { season: null, startAt: 'upload' } : null);
  if (seasonEdit) return <ExamSeasonImport season={seasonEdit.season} startAt={seasonEdit.startAt} onDone={() => setSeasonEdit(null)} />;
  if (importing) return <ImportWizard target={importing} onDone={() => (setImporting(false), setMonday(thisMonday), navigate('timetable'))} existing={tts} />;
  const weekName = shownWeek ? `Week ${shownWeek}` : 'timetable';
  const ownForWeek = ab ? regularFor(tts, shownWeek, monday) : regularFor(tts, null, monday) ?? tt;
  const correct = async () => {
    if (!year || !thisWeek) return;
    const other = thisWeek === 'A' ? 'B' : 'A';
    const s = weekScheduleSchema.parse(year.schedule ?? {});
    await db.update('academic_years', year.id, { schedule: { ...s, overrides: [...s.overrides.filter((o) => startOfWeek(o.week_start, true) !== thisMonday), { week_start: thisMonday, week: other, scope: 'from' }] } });
    toast(`This week is now Week ${other}; the following weeks alternate from here`);
  };
  return (
    <div>
      <PageHeader
        title="Timetable"
        subtitle={rotationPaused ? <span className="flex items-center gap-2 flex-wrap">{year?.name}<Badge tone="warn">exam season</Badge></span> : tt ? <span className="flex items-center gap-2 flex-wrap">{tt.name}{tt.kind !== 'regular' && <Badge tone="warn">{tt.kind === 'exam' ? 'exam timetable' : tt.kind}</Badge>}</span> : year?.name}
        actions={
          <>
            {!readOnly && <Button icon={FileSearch} onClick={() => setSeasonEdit({ season: null, startAt: 'upload' })} data-testid="import-exam-timetable">Import Exam Timetable</Button>}
            {tt && (
            <>
              <AskAi prompt="Help me plan the rest of today around my lessons and deadlines." ctx={['timetable', 'deadlines']} label="Plan my day" />
              <Segmented size="sm" value={view} onChange={setView} options={[{ value: 'interactive', label: phone ? 'Week' : 'Interactive', icon: LayoutGrid }, { value: 'day', label: 'Day', icon: CalendarDays }, ...(tt.source_resource_id ? [{ value: 'original' as const, label: 'View original', icon: Eye }] : [])]} />
            </>
            )}
          </>
        }
      />
      <div className="card px-3 py-2.5 mb-3 flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="week-bar">
        <div className="flex items-center gap-1 text-[12.5px]">
          <IconButton icon={ChevronLeft} label="Previous week" onClick={() => setMonday(addDays(monday, -7))} />
          <span className="min-w-[120px] text-center font-medium">{monday === thisMonday ? 'This week' : `Week of ${format(parseISO(monday), 'd MMM')}`}</span>
          <IconButton icon={ChevronRight} label="Next week" onClick={() => setMonday(addDays(monday, 7))} />
          {monday !== thisMonday && <Button size="sm" variant="ghost" onClick={() => setMonday(thisMonday)}>Current week</Button>}
        </div>
        {ab && (
          <div className="inline-flex p-0.5 rounded-xl bg-hover border border-line" role="tablist" aria-label="Viewing timetable">
            {(['A', 'B'] as const).map((w) => (
              <button key={w} role="tab" aria-selected={!rotationPaused && shownWeek === w} onClick={() => shownWeek !== w && setMonday(nearestWeekOf(schedule, w, monday === thisMonday ? thisMonday : monday, dayEvents))} className={cx('h-8 px-3.5 rounded-lg text-[13px] font-semibold flex items-center gap-1.5 transition-all', !rotationPaused && shownWeek === w ? 'bg-panel text-ink shadow-card' : 'text-muted hover:text-ink')}>
                Week {w}
                {thisWeek === w && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-label="this week" />}
                {!regularFor(tts, w, today) && <span className="text-[10.5px] font-normal text-subtle">· none yet</span>}
              </button>
            ))}
          </div>
        )}
        {rotationPaused && <span className="text-[12.5px] text-muted" data-testid="rotation-paused">Exam season — Week A/B paused this week</span>}
        {ab && thisWeek && (
          <div className="text-[12.5px] text-muted">
            Current school week: <b className="text-ink">Week {thisWeek}</b>
            {!readOnly && <button className="ml-2 text-accent" onClick={correct} title="Corrects this week and the following weeks">This week should actually be Week {thisWeek === 'A' ? 'B' : 'A'}</button>}
          </div>
        )}
        <div className="flex flex-wrap gap-2 ml-auto">
          {!readOnly && ownForWeek && <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>Edit {weekName}</Button>}
          {!readOnly && (tts.length > 0 || ab) && <Button size="sm" icon={Upload} onClick={() => setImporting(ab ? shownWeek ?? 'A' : 'every')}>{ownForWeek ? `Replace ${weekName}` : `Add ${weekName}`}</Button>}
          <Button size="sm" variant="ghost" icon={Settings2} onClick={() => setAdvanced(true)}>Advanced</Button>
        </div>
      </div>
      <SeasonList onEdit={(season, startAt) => setSeasonEdit({ season, startAt })} />
      {!tt ? (
        <Empty icon={Upload} title={ab ? `No ${weekName} timetable yet` : 'Set up your school timetable'} action={!readOnly && <Button variant="primary" icon={Upload} onClick={() => setImporting(tts.length || ab ? shownWeek ?? 'every' : 'setup')}>{ab ? `Add ${weekName}` : 'Set up timetable'}</Button>}>
          {ab ? `Upload the ${weekName} document. The other week is not changed. If an existing timetable is really ${weekName}, assign it in Advanced instead of uploading it again.` : 'Upload Week A and Week B (or one timetable if every week is the same): PDF, screenshot or photo. You check everything before it is saved.'}
        </Empty>
      ) : (
        <>
          {fallback && tt.id === fallback.id && <div className="mb-3 rounded-xl border border-line bg-hover/60 px-3 py-2 text-[12.5px] text-muted">There is no {weekName} timetable yet, so “{fallback.name}” is shown. <button className="text-accent font-medium" onClick={() => setAdvanced(true)}>Assign it to Week A or B</button> or <button className="text-accent font-medium" onClick={() => setImporting(shownWeek ?? 'A')}>add {weekName}</button>.</div>}
          <Legend />
          {view === 'interactive' && <WeekGrid tt={tt} monday={monday} />}
          {view === 'day' && <DayView week={shownWeek} />}
          {view === 'original' && tt.source_resource_id && <Original resourceId={tt.source_resource_id} />}
        </>
      )}
      {editing && ownForWeek && <EditTimetable tt={ownForWeek} onClose={() => setEditing(false)} />}
      {advanced && year && <RotationSettings onClose={() => setAdvanced(false)} />}
    </div>
  );
}

/** Year-level rotation: single week or A/B, which week this is, holidays, corrections, and which timetable is which. */
function RotationSettings({ onClose }: { onClose: () => void }) {
  const { year, readOnly } = useYear();
  const tts = useTable('timetables');
  const events = useTable('events');
  const dayEvents = useDayEvents();
  const { today } = useNow();
  const { toast } = useDialogs();
  const monday = startOfWeek(today, true);
  const cur = weekScheduleSchema.parse(year?.schedule ?? {});
  const [s, setS] = useState<WeekSchedule>(cur);
  const [tags, setTags] = useState<Record<string, 'A' | 'B' | ''>>(() => Object.fromEntries(tts.filter((t) => t.kind === 'regular').map((t) => [t.id, (t.week ?? '') as any])));
  const [ov, setOv] = useState({ week_start: addDays(monday, 7), week: 'A' as 'A' | 'B', scope: 'only' as 'only' | 'from' });
  const [ttOpen, setTtOpen] = useState<TT | null>(null);
  const thisLetter = weekLetterFor({ ...s, mode: 'ab' }, today, dayEvents) ?? 'A';
  const setThisWeek = (w: 'A' | 'B') => setS({ ...s, mode: 'ab', reference_monday: monday, reference_week: w, overrides: s.overrides.filter((o) => startOfWeek(o.week_start, true) < monday || o.scope === 'only') .filter((o) => !(o.scope === 'only' && startOfWeek(o.week_start, true) === monday)) });
  const preview = Array.from({ length: 8 }, (_, i) => addDays(monday, i * 7)).map((m) => ({ m, w: weekLetterFor({ ...s, mode: 'ab' }, m, dayEvents), holiday: !isSchoolWeek(m, dayEvents) }));
  const save = async () => {
    if (!year) return;
    try {
      const next = s.mode === 'ab' && !s.reference_monday ? { ...s, reference_monday: monday } : s;
      await db.update('academic_years', year.id, { schedule: next });
      for (const t of tts.filter((x) => x.kind === 'regular')) {
        const w = tags[t.id] || null;
        if ((t.week ?? null) !== w) await db.update('timetables', t.id, { week: w });
      }
      toast('Rotation saved');
      onClose();
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  return (
    <Modal open onClose={onClose} title="Advanced timetable options" description={year?.name} width={600} footer={<><Button onClick={onClose}>Cancel</Button>{!readOnly && <Button variant="primary" onClick={save}>Save</Button>}</>}>
      <div className="space-y-4 text-[13px]">
        <Segmented value={s.mode} onChange={(m) => setS({ ...s, mode: m })} options={[{ value: 'single', label: 'Same every week' }, { value: 'ab', label: 'Week A / Week B' }]} />
        {s.mode === 'ab' && (
          <>
            <div role="group" aria-labelledby="rot-this-week">
              <span className="label" id="rot-this-week">This week is</span>
              <div className="flex gap-2">{(['A', 'B'] as const).map((w) => <button key={w} type="button" onClick={() => setThisWeek(w)} className={cx('h-9 px-4 rounded-lg border font-semibold', thisLetter === w ? 'bg-accent text-accent-ink border-accent' : 'border-line')}>Week {w}</button>)}</div>
              <span className="block text-[12px] text-subtle mt-1">Sets the starting point. The rotation then alternates every week — calendar week numbers are not used.</span>
            </div>
            <Field label="School holidays">
              <Select value={s.holidays} onChange={(e) => setS({ ...s, holidays: e.target.value as any })}>
                <option value="continue">The rotation continues through holidays (each calendar week counts)</option>
                <option value="pause">Holidays pause the rotation (a week with no school days doesn’t count)</option>
              </Select>
            </Field>
            <div>
              <div className="section-title mb-1">Next weeks</div>
              <div className="flex flex-wrap gap-1.5">{preview.map((p) => <span key={p.m} className={cx('chip border', p.holiday ? 'border-line text-subtle' : 'border-line')} title={p.holiday ? 'No school days' : undefined}>{format(parseISO(p.m), 'd MMM')} · <b>{p.holiday ? 'holiday' : p.w}</b></span>)}</div>
            </div>
            <div>
              <div className="section-title mb-1">Corrections</div>
              {s.overrides.length ? s.overrides.map((o, i) => <div key={i} className="flex items-center gap-2 py-0.5"><span className="flex-1">Week of {format(parseISO(startOfWeek(o.week_start, true)), 'd MMM yyyy')} is Week {o.week} {o.scope === 'only' ? '(that week only)' : '(and the rotation continues from there)'}</span><button className="text-danger text-[12px]" onClick={() => setS({ ...s, overrides: s.overrides.filter((_, j) => j !== i) })}>Remove</button></div>) : <div className="text-subtle text-[12.5px]">None. Use this when the school swaps a week or restarts the rotation.</div>}
              <div className="flex flex-wrap items-end gap-2 mt-2">
                <Field label="Week of"><Input type="date" value={ov.week_start} onChange={(e) => setOv({ ...ov, week_start: e.target.value })} /></Field>
                <Field label="is"><Select value={ov.week} onChange={(e) => setOv({ ...ov, week: e.target.value as any })}><option value="A">Week A</option><option value="B">Week B</option></Select></Field>
                <Field label="Applies to"><Select value={ov.scope} onChange={(e) => setOv({ ...ov, scope: e.target.value as any })}><option value="only">That week only</option><option value="from">That week and after</option></Select></Field>
                <Button size="sm" onClick={() => ov.week_start && setS({ ...s, overrides: [...s.overrides, ov] })}>Add</Button>
              </div>
            </div>
          </>
        )}
        <div>
          <div className="section-title mb-1">Which timetable is which</div>
          {tts.filter((t) => t.kind === 'regular').length ? tts.filter((t) => t.kind === 'regular').map((t) => (
            <div key={t.id} className="flex items-center gap-2 py-1">
              <span className="flex-1 truncate">{t.name}{t.valid_to ? <span className="text-subtle"> · ended {t.valid_to}</span> : ''}</span>
              <Select className="!w-40 !h-8" value={tags[t.id] ?? ''} onChange={(e) => setTags({ ...tags, [t.id]: e.target.value as any })} aria-label={`Week for ${t.name}`}><option value="">Every week</option><option value="A">Week A</option><option value="B">Week B</option></Select>
            </div>
          )) : <div className="text-subtle text-[12.5px]">No timetable yet.</div>}
          <div className="text-[12px] text-subtle mt-1">Assigning an existing timetable doesn’t re-upload or change it. Exam and special timetables replace the normal one on their own dates.</div>
        </div>
        <div>
          <div className="section-title mb-1">All timetables (older versions, exam and special)</div>
          {tts.map((t) => (
            <div key={t.id} className="flex items-center gap-2 py-0.5 text-[12.5px]">
              <span className="flex-1 truncate">{t.name}{t.week ? ` · Week ${t.week}` : ''}{t.kind !== 'regular' ? ` · ${t.kind}` : ''}{t.valid_from || t.valid_to ? <span className="text-subtle"> · {t.valid_from ?? '…'} to {t.valid_to ?? '…'}</span> : ''}{!t.active && <span className="text-subtle"> · inactive</span>}</span>
              {!readOnly && <Button size="sm" variant="ghost" onClick={() => setTtOpen(t)}>Settings</Button>}
            </div>
          ))}
          <div className="text-[12px] text-subtle mt-1">School holidays are calendar events of type “School holiday”: lessons are hidden on those days.</div>
        </div>
        {ttOpen && <TimetableSettings tt={ttOpen} ab={s.mode === 'ab'} onClose={() => setTtOpen(null)} />}
      </div>
    </Modal>
  );
}

const RANK: Record<string, number> = { summative: 6, formative: 5, meeting: 4, event: 3, session: 2, reminder: 1 };
const strongestHighlight = (items: Highlight[]) => [...items].sort((a, b) => (RANK[b.kind] ?? 0) - (RANK[a.kind] ?? 0))[0];

/** Small tinted label for one date-specific activity, with its own times (it may cover only part of the period). */
function HighlightPill({ h }: { h: Highlight }) {
  const c = HIGHLIGHT_DEFAULTS[h.kind].color;
  return (
    <div className="mt-1 text-[10.5px] font-semibold rounded px-1.5 py-0.5 truncate text-left border" style={{ background: c + '1a', borderColor: c + '55', color: c }} title={`${h.badge ?? HIGHLIGHT_DEFAULTS[h.kind].label}: ${h.title}${h.time ? ` ${h.time}${h.end && h.end !== h.time ? '–' + h.end : ''}` : ''}`}>
      {HIGHLIGHT_DEFAULTS[h.kind].icon} {h.badge && <span className="uppercase tracking-wide mr-0.5">{h.badge}</span>}{h.time ? <span className="tabular font-normal">{h.time}{h.end && h.end !== h.time ? `–${h.end}` : ''} </span> : null}{h.title}
    </div>
  );
}

/** Meetings, events, sessions and reminders before the first period or after the last one on a date. */
function outsideSchool(lessons: Lesson[], items: Item[], sessions: { id: string; title: string; start: string; end: string; status: string }[], date: string) {
  const timed = lessons.filter((l) => l.start && l.end);
  const first = timed.length ? timed.reduce((m, l) => (l.start! < m ? l.start! : m), '99:99') : null;
  const last = timed.length ? timed.reduce((m, l) => (l.end! > m ? l.end! : m), '00:00') : null;
  const acts: Highlight[] = [
    ...items.filter((i) => i.time && (i.cat === 'meeting' || i.cat === 'event' || i.cat === 'reminder') && !i.cancelled).map((i) => ({ kind: (i.cat === 'reminder' ? 'reminder' : i.cat) as any, title: i.title, ref: { type: i.table === 'reminders' ? 'reminder' : 'event', id: i.id } as any, time: i.time, end: i.endTime })),
    ...sessions.filter((s) => s.start.slice(0, 10) === date && s.status === 'planned').map((s) => ({ kind: 'session' as const, title: s.title, ref: { type: 'study_session' as const, id: s.id }, time: s.start.slice(11, 16), end: s.end.slice(11, 16) })),
  ].sort((a, b) => a.time!.localeCompare(b.time!));
  if (!first || !last) return { before: [], after: acts };
  return { before: acts.filter((a) => (a.end ?? a.time!) <= first && a.time! < first), after: acts.filter((a) => a.time! >= last) };
}

function OutsideRow({ label, cells }: { label: string; cells: Highlight[][] }) {
  return (
    <tr>
      <td className="border border-line px-2 py-1.5 bg-elev align-top text-[12px] font-semibold text-muted">{label}</td>
      {cells.map((items, c) => <td key={c} className="border border-line px-1.5 py-1 align-top bg-elev/50">{items.map((h, k) => <HighlightPill key={k} h={h} />)}</td>)}
    </tr>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-3 text-[11.5px] text-muted mb-3">
      {(['summative', 'formative', 'meeting', 'event', 'session', 'reminder'] as const).map((k) => <span key={k} className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: HIGHLIGHT_DEFAULTS[k].color }} />{HIGHLIGHT_DEFAULTS[k].icon} {HIGHLIGHT_DEFAULTS[k].label}</span>)}
    </div>
  );
}

/** The week laid out like the original document: day columns × period rows, with this week's dates. */
function WeekGrid({ tt, monday }: { tt: TT; monday: string }) {
  const { today, wall } = useNow();
  const assignments = useTable('assignments');
  const events = useTable('events');
  const dayEvents = useDayEvents();
  const { year } = useYear();
  const schedule = year?.schedule ?? null;
  const { get } = useSubjects();
  const [pop, setPop] = useState<{ lesson: Lesson; date: string } | null>(null);
  const weekOffset = monday === startOfWeek(today, true) ? 0 : 1;
  const isCycle = tt.rotation.mode === 'day_cycle';
  // Map each column to the date it falls on in the shown week (or for cycles, the next dates).
  // Single-week timetables only ever map onto the 7 days of the shown week; a both-weeks document spans two weeks,
  // each half picked by the year's Week A/B for that date.
  const colDates = useMemo(() => {
    const out: (string | null)[] = tt.columns.map(() => null);
    const halves = columnInfo(tt).some((c) => c.half);
    const noSchool = (d: string) => isNoSchoolDay(d, events);
    for (let i = 0; i < (isCycle ? 21 : halves ? 14 : 7); i++) {
      const d = addDays(monday, i);
      const c = columnForDate(tt, d, isCycle ? noSchool : () => false, weekLetterFor(schedule, d, dayEvents));
      if (c !== null && out[c] === null) out[c] = d;
    }
    return out;
  }, [tt, monday, schedule, events, isCycle]);
  const sessions = useTable('study_sessions');
  const reminders = useTable('reminders');
  const subjectColors = useSettings().appearance.timetable_subject_colors;
  const exams = useTable('exams');
  const periods = useTable('academic_periods');
  const examDay = tt.columns.map((_, c) => !!colDates[c] && examReplacesLessons(colDates[c]!, dayEvents));
  const lessonsByCol = tt.columns.map((_, c) => (colDates[c] && !examDay[c] ? lessonsInColumn(tt, c) : []));
  const hl = tt.columns.map((_, c) => (colDates[c] ? highlightsForDate(lessonsByCol[c], colDates[c]!, assignments, events, { sessions, reminders, exams }) : null));
  // Activities before the first or after the last period of each day: shown in extra rows only when there are some.
  const outside = tt.columns.map((_, c) => (colDates[c] ? outsideSchool(lessonsByCol[c], collectItems({ assignments, events, reminders }, colDates[c]!, colDates[c]!), sessions, colDates[c]!) : { before: [], after: [] }));
  const anyBefore = outside.some((o) => o.before.length);
  const anyAfter = outside.some((o) => o.after.length);
  const nowMin = +wall.slice(11, 13) * 60 + +wall.slice(14, 16);
  return (
    <div>
      <div className="card overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
        <table className="w-full border-collapse text-center text-[12.5px]" style={{ minWidth: 120 + tt.columns.length * 150 }}>
          <thead>
            <tr>
              <th className="border border-line bg-elev px-2 py-2 w-[90px] text-[12px]">Period</th>
              {tt.columns.map((c, i) => (
                <th key={i} className={cx('border border-line px-2 py-2 font-semibold', colDates[i] === today ? 'bg-accent-soft' : 'bg-elev')}>
                  {examDay[i] ? format(parseISO(colDates[i]!), 'EEEE') : c}
                  {colDates[i] && <div className="text-[11px] font-normal text-muted">{format(parseISO(colDates[i]!), 'EEE d MMM')}</div>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {anyBefore && <OutsideRow label="Before school" cells={outside.map((o) => o.before)} />}
            {tt.rows.map((row, r) => {
              const nowRow = row.start && row.end && +row.start.slice(0, 2) * 60 + +row.start.slice(3) <= nowMin && nowMin < +row.end.slice(0, 2) * 60 + +row.end.slice(3);
              return (
                <tr key={row.id}>
                  <td className={cx('border border-line px-2 py-2 bg-elev align-top', nowRow && weekOffset === 0 && 'bg-accent-soft')}>
                    <div className="font-semibold">{row.label}</div>
                    <div className="text-[11px] text-muted tabular">{row.start}{row.end ? `–${row.end}` : ''}</div>
                  </td>
                  {tt.columns.map((_, c) => {
                    if (examDay[c]) {
                      if (r !== 0) return null;
                      const season = seasonOn(periods, colDates[c]!);
                      if (season) return <td key={c} rowSpan={tt.rows.length} className="border border-line align-top p-2 bg-elev text-left text-[12px]" data-testid="exam-day"><div className="font-semibold mb-1">{season.name}</div><SeasonDayList season={season} date={colDates[c]!} compact /></td>;
                      const list = exams.filter((x) => x.date === colDates[c]).sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''));
                      return <td key={c} rowSpan={tt.rows.length} className="border border-line align-top p-2 bg-elev text-left text-[12px]" data-testid="exam-day"><div className="font-semibold mb-1">Exam timetable</div>{list.length ? list.map((x) => <div key={x.id} className="mb-1"><span className="tabular text-muted">{x.time ?? ''}{x.time && x.duration_minutes ? `–${minutesToWall(wallMinutes(`${x.date}T${x.time}`) + x.duration_minutes).slice(11)}` : ''}</span> {x.title}{x.location && <span className="text-muted"> · {x.location}</span>}</div>) : <div className="text-muted">No exams listed for this day. Normal lessons are hidden during the exam session.</div>}</td>;
                    }
                    const cell = tt.cells.find((x) => x.col === c && x.row <= r && r < x.row + x.rowspan);
                    if (cell && cell.row !== r) return null;
                    // An empty slot (e.g. a break row with no cell) can still be clicked to schedule something then.
                    const lesson = lessonsByCol[c].find((l) => l.row === r) ?? (colDates[c] ? ({ slot: `${tt.id}:${c}:${r}`, row: r, col: c, label: '', rowLabel: row.label, start: row.start, end: row.end, kind: row.kind === 'lunch' ? 'lunch' : row.kind === 'break' ? 'break' : 'free', subject_id: null, teacher: '', room: '', class_code: '' } as any as Lesson) : null);
                    const items = lesson ? hl[c]?.map.get(lesson.slot) ?? [] : [];
                    const subj = get(cell?.subject_id);
                    const kind = cell?.kind ?? (row.kind === 'break' || row.kind === 'lunch' ? 'break' : 'free');
                    const strongest = strongestHighlight(items);
                    const accent = strongest ? HIGHLIGHT_DEFAULTS[strongest.kind].color : kind === 'lesson' && subjectColors && subj?.color ? subj.color : null;
                    return (
                      <td key={c} rowSpan={cell?.rowspan ?? 1} style={{ height: 1 }} className={cx('border border-line p-0 align-top', colDates[c] === today && 'bg-accent-soft/20')}>
                        <button
                          onClick={() => lesson && colDates[c] && setPop({ lesson, date: colDates[c]! })}
                          className={cx('w-full h-full min-h-[70px] px-2 py-2 text-center transition-colors hover:bg-hover', kind === 'lesson' ? 'bg-panel' : kind === 'free' || kind === 'study' ? 'tt-dashed' : 'bg-elev', cell && cell.confidence < 0.75 && 'outline outline-2 -outline-offset-2 outline-warn')}
                          style={accent ? { background: accent + (strongest ? '17' : '10'), boxShadow: `inset 3px 0 0 ${accent}` } : undefined}
                          aria-label={`${cell?.label || kind} ${row.label}${items.length ? ' — ' + items.map((h) => `${h.badge ? h.badge + ' ' : ''}${HIGHLIGHT_DEFAULTS[h.kind].label}: ${h.title}`).join(', ') : ''}`}
                          data-highlight={strongest?.kind ?? ''}
                        >
                          {cell?.label && <div className="font-semibold leading-tight">{cell.label}</div>}
                          {!cell?.label && kind !== 'lesson' && <div className="text-muted capitalize">{kind === 'registration' ? 'Registration' : kind}</div>}
                          {cell?.class_code && <div className="text-[11px] text-muted leading-tight truncate">{cell.class_code}</div>}
                          {cell?.teacher && <div className="text-[11px] text-muted leading-tight truncate">{cell.teacher}</div>}
                          {cell?.room && <div className="text-[11px] text-muted leading-tight">{cell.room}</div>}
                          {items.map((h, k) => <HighlightPill key={k} h={h} />)}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {anyAfter && <OutsideRow label="After school" cells={outside.map((o) => o.after)} />}
          </tbody>
        </table>
      </div>
      {pop && <LessonPopover lesson={pop.lesson} date={pop.date} onClose={() => setPop(null)} />}
    </div>
  );
}

function DayView({ week }: { week: 'A' | 'B' | null }) {
  const { today, wall } = useNow();
  const tts = useTable('timetables');
  const events = useTable('events');
  const dayEvents = useDayEvents();
  const assignments = useTable('assignments');
  const { get } = useSubjects();
  const [date, setDate] = useState(today);
  const [pop, setPop] = useState<Lesson | null>(null);
  const { year } = useYear();
  // Choosing Week A/B in the week bar moves the day view to the next school day of that week (today if it is one).
  useEffect(() => {
    if (!week || weekLetterFor(year?.schedule, date, dayEvents) === week) return;
    for (let i = 0; i < 70; i++) {
      const d = addDays(today, i);
      if (weekLetterFor(year?.schedule, d, dayEvents) === week && lessonsForDate(tts, d, dayEvents, year?.schedule).length) return setDate(d);
    }
  }, [week]);
  const letter = weekLetterFor(year?.schedule, date, dayEvents);
  const lessons = lessonsForDate(tts, date, dayEvents, year?.schedule);
  const sessions = useTable('study_sessions');
  const reminders = useTable('reminders');
  const quick = useQuickAdd();
  const exams = useTable('exams');
  const daySeason = seasonOn(useTable('academic_periods'), date);
  const todaysExams = exams.filter((x) => x.date === date).sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''));
  const { map } = highlightsForDate(lessons, date, assignments, events, { sessions, reminders, exams });
  const out = outsideSchool(lessons, collectItems({ assignments, events, reminders }, date, date), sessions, date);
  const nowT = wall.slice(11, 16);
  const subjectColors = useSettings().appearance.timetable_subject_colors;
  const OutList = ({ label, items }: { label: string; items: Highlight[] }) => (items.length ? <div className="mb-2"><div className="section-title mb-1">{label}</div><div className="card px-3 py-2">{items.map((h, k) => <HighlightPill key={k} h={h} />)}</div></div> : null);
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <Button size="sm" variant="ghost" onClick={() => setDate(addDays(date, -1))}>‹</Button>
        <div className="text-center"><div className="font-semibold">{format(parseISO(date), 'EEEE d MMMM')}{letter && <Badge tone="accent" className="ml-2">Week {letter}</Badge>}</div>{date !== today && <button className="text-[12px] text-accent" onClick={() => setDate(today)}>Back to today</button>}</div>
        <Button size="sm" variant="ghost" onClick={() => setDate(addDays(date, 1))}>›</Button>
      </div>
      {daySeason ? <div className="mb-3"><div className="section-title mb-1">{daySeason.name}{(daySeason.display_mode ?? 'replace') === 'replace' ? ' (instead of lessons)' : ''}</div><div className="card px-3 py-2"><SeasonDayList season={daySeason} date={date} /></div></div> : todaysExams.length > 0 && <div className="mb-3"><div className="section-title mb-1">Exams{examReplacesLessons(date, dayEvents) ? ' (instead of lessons)' : ''}</div><div className="card px-3 py-2 text-[13px]">{todaysExams.map((x) => <div key={x.id} className="py-0.5"><span className="tabular text-muted">{x.time ?? 'Time not set'}</span> {x.title}{x.location && <span className="text-muted"> · {x.location}</span>}</div>)}</div></div>}
      {lessons.length > 0 && <OutList label="Before school" items={out.before} />}
      {lessons.length ? (
        <div className="space-y-2">
          {lessons.map((l) => {
            const s = get(l.subject_id);
            const items = map.get(l.slot) ?? [];
            const isNow = date === today && l.start && l.end && l.start <= nowT && nowT < l.end;
            return (
              <button key={l.slot} onClick={() => setPop(l)} className={cx('w-full text-left card px-4 py-3 flex gap-3', isNow && 'ring-2 ring-accent/50')} style={{ borderLeft: `4px solid ${items.length ? HIGHLIGHT_DEFAULTS[strongestHighlight(items).kind].color : subjectColors && s?.color ? s.color : 'rgb(var(--line))'}` }}>
                <div className="w-16 text-[12px] text-muted tabular">{l.start}<br />{l.end}</div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-[15px]">{l.label || (l.kind === 'free' ? 'Free' : l.rowLabel)} <span className="text-[12px] text-subtle font-normal">{l.rowLabel}</span>{isNow && <Badge tone="accent" className="ml-2">Now</Badge>}</div>
                  <div className="text-[12.5px] text-muted">{[l.room && `Room ${l.room}`, l.teacher].filter(Boolean).join(' · ')}</div>
                  {items.map((h, k) => <HighlightPill key={k} h={h} />)}
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <>
          <Empty compact icon={CalendarDays} title="No lessons this day" action={<Button size="sm" icon={Users} onClick={() => quick.open('meeting', { date })}>Schedule something</Button>} />
          <OutList label="Agenda" items={out.after} />
        </>
      )}
      {lessons.length > 0 && <div className="mt-2"><OutList label="After school" items={out.after} /></div>}
      {pop && <LessonPopover lesson={pop} date={date} onClose={() => setPop(null)} />}
    </div>
  );
}

function LessonPopover({ lesson, date, onClose }: { lesson: Lesson; date: string; onClose: () => void }) {
  const { get } = useSubjects();
  const s = get(lesson.subject_id);
  const assignments = useTable('assignments');
  const assessments = useTable('assessments');
  const resources = useTable('resources');
  const quick = useQuickAdd();
  const { navigate } = useNav();
  const { today } = useNow();
  const subjTasks = assignments.filter((a) => a.subject_id === lesson.subject_id && !a.archived && !['done', 'graded', 'cancelled'].includes(a.status) && a.due_date && a.due_date >= today).sort((a, b) => a.due_date!.localeCompare(b.due_date!));
  const recent = assessments.filter((a) => a.subject_id === lesson.subject_id && a.source === 'assessment').sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
  const minutes = lesson.start && lesson.end ? (+lesson.end.slice(0, 2) * 60 + +lesson.end.slice(3)) - (+lesson.start.slice(0, 2) * 60 + +lesson.start.slice(3)) : null;
  const events = useTable('events');
  const dayEvents = useDayEvents();
  const sessions = useTable('study_sessions');
  const reminders = useTable('reminders');
  const exams = useTable('exams');
  const here = highlightsForDate([lesson], date, assignments, events, { sessions, reminders, exams }).map.get(lesson.slot) ?? [];
  return (
    <Modal open onClose={onClose} title={<span className="flex items-center gap-2">{s && <SubjectDot color={s.color} size={10} />}{lesson.label || lesson.rowLabel || (lesson.kind === 'lunch' ? 'Lunch' : lesson.kind === 'break' ? 'Break' : 'Free')}</span>} description={`${format(parseISO(date), 'EEEE d MMMM')} · ${lesson.rowLabel} · ${lesson.start ?? ''}–${lesson.end ?? ''}`} width={520}>
      <div className="space-y-4 text-[13px]">
        <div className="grid grid-cols-3 gap-2">
          <div><div className="text-[11.5px] text-muted">Teacher</div>{lesson.teacher || '—'}</div>
          <div><div className="text-[11.5px] text-muted">Classroom</div>{lesson.room || '—'}</div>
          <div><div className="text-[11.5px] text-muted">Class</div><span className="truncate block">{lesson.class_code || '—'}</span></div>
        </div>
        {lesson.subject_id && (
          <>
            <div><div className="section-title mb-1">Upcoming work</div>{subjTasks.length ? subjTasks.slice(0, 5).map((a) => <button key={a.id} onClick={() => (onClose(), navigate('task', { id: a.id }))} className="w-full text-left flex justify-between py-1 hover:text-accent"><span>{a.title}</span><Badge tone={a.classification === 'summative' ? 'danger' : a.classification === 'formative' ? 'warn' : 'muted'}>{a.due_date}</Badge></button>) : <div className="text-subtle">Nothing upcoming.</div>}</div>
            {recent.length > 0 && <div><div className="section-title mb-1">Recent grades</div>{recent.map((a) => <div key={a.id} className="flex justify-between py-0.5"><span>{a.title}</span><span className="text-muted tabular">{['A', 'B', 'C', 'D'].map((c) => (a.levels as any)[c] ?? '–').join(' / ')}</span></div>)}</div>}
            <div className="text-[12px] text-muted">{resources.filter((r) => r.subject_id === lesson.subject_id).length} study materials · <button className="underline" onClick={() => (onClose(), navigate('subject', { id: lesson.subject_id! }))}>Open subject</button></div>
          </>
        )}
        {here.length > 0 && (
          <div>
            <div className="section-title mb-1">On {format(parseISO(date), 'EEE d MMM')} in this period</div>
            {here.map((h, k) => <div key={k} className="flex items-center gap-2 py-0.5"><span className="h-2 w-2 rounded-full shrink-0" style={{ background: HIGHLIGHT_DEFAULTS[h.kind].color }} /><span className="text-muted w-16 shrink-0">{h.badge ?? HIGHLIGHT_DEFAULTS[h.kind].label}</span><span className="flex-1 truncate">{h.title}</span>{h.time && <span className="tabular text-muted">{h.time}{h.end && h.end !== h.time ? `–${h.end}` : ''}</span>}</div>)}
          </div>
        )}
        <div>
          <div className="section-title mb-1">Schedule on {format(parseISO(date), 'EEE d MMM')}{lesson.start ? `, ${lesson.start}` : ''}</div>
          <div className="flex flex-wrap gap-2" data-testid="schedule-here">
            <Button size="sm" icon={Users} onClick={() => (onClose(), quick.open('meeting', { date, time: lesson.start, end: lesson.end, subject_id: lesson.subject_id }))}>Meeting</Button>
            <Button size="sm" icon={CalendarDays} onClick={() => (onClose(), quick.open('event', { date, time: lesson.start, end: lesson.end }))}>Event</Button>
            {lesson.subject_id && <Button size="sm" icon={ClipboardCheck} onClick={() => (onClose(), quick.open('assessment', { subject_id: lesson.subject_id, due_date: date, start_time: lesson.start, duration_minutes: minutes, timetable_slot: lesson.slot, teacher: lesson.teacher, classroom: lesson.room }))}>Assessment</Button>}
            <Button size="sm" icon={ListTodo} onClick={() => (onClose(), quick.open('assignment', { subject_id: lesson.subject_id, due_date: date }))}>Assignment</Button>
            <Button size="sm" icon={CheckSquare} onClick={() => (onClose(), quick.open('task', { due_date: date, due_time: lesson.start }))}>Task</Button>
            <Button size="sm" icon={Bell} onClick={() => (onClose(), quick.open('reminder', { date, time: lesson.start }))}>Reminder</Button>
            <Button size="sm" icon={TimerIcon} onClick={() => (onClose(), quick.open('study', { date, time: lesson.start, subject_id: lesson.subject_id, duration: minutes ?? 45 }))}>Study session</Button>
          </div>
          <div className="text-[11.5px] text-subtle mt-1.5">Times are filled from this period and can be changed. The subject is only a suggestion.</div>
        </div>
        {lesson.subject_id && <Button size="sm" variant="ghost" icon={TimerIcon} onClick={async () => (await api.timer.command({ type: 'start', mode: 'stopwatch', subject_id: lesson.subject_id }), onClose(), navigate('study'))}>Start the study timer now</Button>}
      </div>
    </Modal>
  );
}

function Original({ resourceId }: { resourceId: string }) {
  const [src, setSrc] = useState<{ url: string; pdf: boolean } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.files.readResource(resourceId).then(async (f: any) => {
      if (f.mime === 'application/pdf') {
        const { importTimetable: _ } = await import('../lib/docimport');
        void _;
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
        const doc = await pdfjs.getDocument({ data: b64ToBytes(f.bytes), isEvalSupported: false }).promise;
        const page = await doc.getPage(1);
        const vp = page.getViewport({ scale: 2 });
        const c = document.createElement('canvas');
        c.width = vp.width;
        c.height = vp.height;
        await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
        setSrc({ url: c.toDataURL('image/png'), pdf: true });
      } else setSrc({ url: `data:${f.mime};base64,${f.bytes}`, pdf: false });
    }).catch((e: any) => setErr(e.message));
  }, [resourceId]);
  if (err) return <div className="text-danger text-[13px]">{err}</div>;
  return (
    <div>
      <div className="flex gap-1 mb-2"><IconButton icon={ZoomOut} label="Zoom out" onClick={() => setZoom(Math.max(0.3, zoom - 0.2))} /><span className="text-[12px] text-muted self-center w-12 text-center">{Math.round(zoom * 100)}%</span><IconButton icon={ZoomIn} label="Zoom in" onClick={() => setZoom(Math.min(4, zoom + 0.2))} /><Button size="sm" variant="ghost" onClick={() => setZoom(1)}>Fit</Button></div>
      <div className="card overflow-auto max-h-[75vh]" style={{ touchAction: 'pan-x pan-y pinch-zoom' }}>{src ? <img src={src.url} alt="Original timetable" style={{ width: `${zoom * 100}%`, maxWidth: 'none' }} /> : <div className="p-8 text-center text-muted text-[13px]">Loading…</div>}</div>
    </div>
  );
}

function TimetableSettings({ tt, ab, onClose }: { tt: TT; ab: boolean; onClose: () => void }) {
  const [t, setT] = useState(tt);
  const { toast, confirm } = useDialogs();
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return (
    <Modal open onClose={onClose} title="Timetable settings" width={560} footer={<div className="flex w-full justify-between"><Button variant="ghost" className="!text-danger" icon={Trash2} onClick={async () => { if (await confirm({ title: `Delete “${tt.name}”?`, message: 'The timetable is removed. Assessments, grades and other history are not affected. The original document stays in your Knowledge Bank.', danger: true, confirmLabel: 'Delete' })) { await db.remove('timetables', tt.id); onClose(); } }}>Delete</Button><div className="flex gap-2"><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => { try { await db.update('timetables', tt.id, t); toast('Saved'); onClose(); } catch (e: any) { toast(e.message, 'danger'); } }}>Save</Button></div></div>}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3"><Field label="Name"><Input value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} /></Field><Field label="Type"><Select value={t.kind} onChange={(e) => setT({ ...t, kind: e.target.value as any })}><option value="regular">Regular</option><option value="exam">Examination timetable</option><option value="temporary">Temporary change</option><option value="special">Special schedule</option></Select></Field></div>
        <div className="grid grid-cols-2 gap-3"><Field label="Valid from (optional)"><Input type="date" value={t.valid_from ?? ''} onChange={(e) => setT({ ...t, valid_from: e.target.value || null })} /></Field><Field label="Valid until (optional)"><Input type="date" value={t.valid_to ?? ''} onChange={(e) => setT({ ...t, valid_to: e.target.value || null })} /></Field></div>
        <Field label="Used in" hint={ab ? 'Which week of the A/B rotation this timetable is for.' : 'Turn on Week A / Week B in Rotation to use two timetables.'}>
          <Select value={t.week ?? ''} onChange={(e) => setT({ ...t, week: (e.target.value || null) as any })}><option value="">Every week</option><option value="A">Week A</option><option value="B">Week B</option></Select>
        </Field>
        <Field label="Days inside this document" hint="Most schools: “Same every week” — A/B weeks are set in Rotation. Use the others only if one document contains both weeks or numbered days.">
          <Select value={t.rotation.mode} onChange={(e) => setT({ ...t, rotation: { ...t.rotation, mode: e.target.value as any } })}><option value="weekdays">Same every week</option><option value="week_ab">Both weeks in this one document (A then B columns)</option><option value="day_cycle">Numbered day cycle (Day 1, Day 2…)</option></Select>
        </Field>
        <Field label="School days"><div className="flex gap-1">{DAYS.map((d, i) => <button key={d} type="button" onClick={() => setT({ ...t, rotation: { ...t.rotation, weekdays: t.rotation.weekdays.includes(i) ? t.rotation.weekdays.filter((x) => x !== i) : [...t.rotation.weekdays, i].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)) } })} className={cx('h-8 w-11 rounded-lg text-[12.5px] border', t.rotation.weekdays.includes(i) ? 'bg-accent text-accent-ink border-accent' : 'border-line text-muted')}>{d}</button>)}</div></Field>
        {t.rotation.mode !== 'weekdays' && <Field label={t.rotation.mode === 'week_ab' ? 'A Monday that is in Week A' : 'A date that is Day 1'}><Input type="date" value={t.rotation.anchor_date ?? ''} onChange={(e) => setT({ ...t, rotation: { ...t.rotation, anchor_date: e.target.value || null } })} /></Field>}
        {t.rotation.mode === 'day_cycle' && <Field label="Days in the cycle"><Input type="number" min={1} max={30} value={t.rotation.cycle_length} onChange={(e) => setT({ ...t, rotation: { ...t.rotation, cycle_length: Math.max(1, +e.target.value || 1) } })} /></Field>}
        <Checkbox checked={t.active} onChange={(v) => setT({ ...t, active: v })} label="Active (used for Today, highlights and reminders)" />
        <div className="text-[12px] text-subtle">School holidays and teacher planning days are calendar events (type “School holiday”) — lessons are hidden on those days.</div>
      </div>
    </Modal>
  );
}

/* ---------------- editing (also the review step of an import) ---------------- */
function GridEditor({ draft, setDraft, subjects }: { draft: { columns: string[]; rows: TT['rows']; cells: TimetableCell[] }; setDraft: (d: any) => void; subjects: { id: string; name: string; color: string }[] }) {
  const [cellEdit, setCellEdit] = useState<{ col: number; row: number } | null>(null);
  const cellAt = (c: number, r: number) => draft.cells.find((x) => x.col === c && x.row <= r && r < x.row + x.rowspan);
  const upsertCell = (c: number, r: number, patch: Partial<TimetableCell>) => {
    const existing = draft.cells.find((x) => x.col === c && x.row === r);
    const cells = existing ? draft.cells.map((x) => (x === existing ? { ...x, ...patch, confidence: 1 } : x)) : [...draft.cells, { col: c, row: r, rowspan: 1, kind: 'lesson', subject_id: null, label: '', class_code: '', teacher: '', room: '', confidence: 1, ...patch }];
    setDraft({ ...draft, cells });
  };
  const ce = cellEdit ? draft.cells.find((x) => x.col === cellEdit.col && x.row === cellEdit.row) : null;
  return (
    <div>
      <div className="overflow-x-auto card">
        <table className="border-collapse text-[12px] text-center" style={{ minWidth: 100 + draft.columns.length * 130 }}>
          <thead>
            <tr>
              <th className="border border-line bg-elev p-1 w-[110px]">Period</th>
              {draft.columns.map((c, i) => <th key={i} className="border border-line bg-elev p-1"><input className="w-full bg-transparent text-center font-semibold outline-none" value={c} onChange={(e) => setDraft({ ...draft, columns: draft.columns.map((x, j) => (j === i ? e.target.value : x)) })} aria-label={`Column ${i + 1} heading`} /></th>)}
              <th className="border border-line p-1"><IconButton icon={Plus} label="Add day column" onClick={() => setDraft({ ...draft, columns: [...draft.columns, `Day ${draft.columns.length + 1}`] })} /></th>
            </tr>
          </thead>
          <tbody>
            {draft.rows.map((row, r) => (
              <tr key={row.id}>
                <td className="border border-line bg-elev p-1 align-top">
                  <input className="w-full bg-transparent font-semibold outline-none text-center" value={row.label} onChange={(e) => setDraft({ ...draft, rows: draft.rows.map((x, j) => (j === r ? { ...x, label: e.target.value } : x)) })} aria-label="Period label" />
                  <div className="flex gap-0.5 justify-center"><input type="time" className={cx('bg-transparent text-[11px] w-[60px] outline-none', !row.start && 'text-warn')} value={row.start ?? ''} onChange={(e) => setDraft({ ...draft, rows: draft.rows.map((x, j) => (j === r ? { ...x, start: e.target.value || null } : x)) })} aria-label="Start" /><input type="time" className="bg-transparent text-[11px] w-[60px] outline-none" value={row.end ?? ''} onChange={(e) => setDraft({ ...draft, rows: draft.rows.map((x, j) => (j === r ? { ...x, end: e.target.value || null } : x)) })} aria-label="End" /></div>
                  <select className="bg-transparent text-[11px] outline-none" value={row.kind} onChange={(e) => setDraft({ ...draft, rows: draft.rows.map((x, j) => (j === r ? { ...x, kind: e.target.value } : x)) })} aria-label="Row type"><option value="lesson">lesson</option><option value="break">break</option><option value="lunch">lunch</option><option value="registration">registration</option><option value="other">other</option></select>
                  <button className="text-[10.5px] text-danger block mx-auto" onClick={() => setDraft({ ...draft, rows: draft.rows.filter((_, j) => j !== r), cells: draft.cells.filter((c) => c.row !== r).map((c) => (c.row > r ? { ...c, row: c.row - 1 } : c)) })}>remove</button>
                </td>
                {draft.columns.map((_, c) => {
                  const cell = cellAt(c, r);
                  if (cell && cell.row !== r) return null;
                  const subj = subjects.find((s) => s.id === cell?.subject_id);
                  const uncertain = cell && cell.confidence < 0.75;
                  return (
                    <td key={c} rowSpan={cell?.rowspan ?? 1} className={cx('border border-line p-0 align-top', uncertain && 'bg-warn/15')}>
                      <button className="w-full min-h-[56px] p-1.5 hover:bg-hover" onClick={() => setCellEdit({ col: c, row: r })} style={subj ? { borderLeft: `3px solid ${subj.color}` } : undefined}>
                        {uncertain && <AlertTriangle size={11} className="text-warn inline mr-0.5" />}
                        <span className="font-medium">{cell?.label || (cell?.kind && cell.kind !== 'lesson' ? cell.kind : '')}</span>
                        {cell?.teacher && <div className="text-[10.5px] text-muted truncate">{cell.teacher}</div>}
                        {cell?.room && <div className="text-[10.5px] text-muted">{cell.room}</div>}
                        {cell?.kind === 'lesson' && !cell.subject_id && cell.label && <div className="text-[10px] text-warn">no subject</div>}
                      </button>
                    </td>
                  );
                })}
                <td />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button size="sm" variant="ghost" icon={Plus} className="mt-2" onClick={() => setDraft({ ...draft, rows: [...draft.rows, { id: uid(), label: `P${draft.rows.length + 1}`, start: null, end: null, kind: 'lesson' }] })}>Add period row</Button>
      {cellEdit && (
        <Modal open onClose={() => setCellEdit(null)} title={`${draft.columns[cellEdit.col]} · ${draft.rows[cellEdit.row]?.label}`} width={460} footer={<Button variant="primary" onClick={() => setCellEdit(null)}>Done</Button>}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Type"><Select value={ce?.kind ?? 'free'} onChange={(e) => upsertCell(cellEdit.col, cellEdit.row, { kind: e.target.value as any })}>{['lesson', 'free', 'study', 'break', 'lunch', 'registration', 'other'].map((k) => <option key={k}>{k}</option>)}</Select></Field>
              <Field label="Subject"><Select value={ce?.subject_id ?? ''} onChange={(e) => upsertCell(cellEdit.col, cellEdit.row, { subject_id: e.target.value || null, label: ce?.label || subjects.find((s) => s.id === e.target.value)?.name || '' })}><option value="">None</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
            </div>
            <Field label="Label (as on the timetable)"><Input value={ce?.label ?? ''} onChange={(e) => upsertCell(cellEdit.col, cellEdit.row, { label: e.target.value })} /></Field>
            <div className="grid grid-cols-3 gap-3"><Field label="Teacher"><Input value={ce?.teacher ?? ''} onChange={(e) => upsertCell(cellEdit.col, cellEdit.row, { teacher: e.target.value })} /></Field><Field label="Room"><Input value={ce?.room ?? ''} onChange={(e) => upsertCell(cellEdit.col, cellEdit.row, { room: e.target.value })} /></Field><Field label="Periods long"><Input type="number" min={1} max={6} value={ce?.rowspan ?? 1} onChange={(e) => upsertCell(cellEdit.col, cellEdit.row, { rowspan: Math.max(1, +e.target.value || 1) })} /></Field></div>
            <Field label="Class code"><Input value={ce?.class_code ?? ''} onChange={(e) => upsertCell(cellEdit.col, cellEdit.row, { class_code: e.target.value })} /></Field>
            {ce && <Button size="sm" variant="ghost" className="!text-danger" onClick={() => (setDraft({ ...draft, cells: draft.cells.filter((x) => x !== ce) }), setCellEdit(null))}>Clear cell</Button>}
          </div>
        </Modal>
      )}
    </div>
  );
}

function EditTimetable({ tt, onClose }: { tt: TT; onClose: () => void }) {
  const { active } = useSubjects();
  const [d, setD] = useState({ columns: tt.columns, rows: tt.rows, cells: tt.cells });
  const { toast } = useDialogs();
  return (
    <Modal open onClose={onClose} title={`Edit ${tt.name}`} width={1100} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => { try { await db.update('timetables', tt.id, d); toast('Timetable saved'); onClose(); } catch (e: any) { toast(e.message, 'danger'); } }}>Save</Button></>}>
      <GridEditor draft={d} setDraft={setD} subjects={active} />
    </Modal>
  );
}

/* ---------------- setup / replace wizard ---------------- */
type Draft = { columns: string[]; rows: TT['rows']; cells: TimetableCell[] };
type Doc = { draft: Draft; pages: string[]; notes: string[]; rawText: string; resourceId: string | null; weekdays: number[]; mode: 'weekdays' | 'day_cycle' };
type DocKey = 'A' | 'B' | 'one';

/**
 * target 'setup': first timetable — Week A/B (upload A, upload B, review both, pick the current week) or one timetable.
 * target 'A' | 'B' | 'every': replace or add that week only; the other week is never touched.
 */
function ImportWizard({ target, onDone, existing }: { target: 'setup' | 'A' | 'B' | 'every'; onDone: () => void; existing: TT[] }) {
  const { active } = useSubjects();
  const { today } = useNow();
  const { year } = useYear();
  const events = useTable('events');
  const dayEvents = useDayEvents();
  const { toast, confirm } = useDialogs();
  const fileRef = useRef<HTMLInputElement>(null);
  const thisMonday = startOfWeek(today, true);
  const [step, setStep] = useState<'kind' | DocKey | 'review' | 'current'>(target === 'setup' ? 'kind' : target === 'every' ? 'one' : target);
  const [setupAB, setSetupAB] = useState(false);
  const [docs, setDocs] = useState<Partial<Record<DocKey, Doc>>>({});
  const [working, setWorking] = useState<{ msg: string; pct: number } | null>(null);
  const [tab, setTab] = useState<DocKey>('A');
  const [current, setCurrent] = useState<'A' | 'B'>(weekLetterFor(year?.schedule, today, dayEvents) ?? 'A');
  const [validFrom, setValidFrom] = useState(today);
  const [replace, setReplace] = useState(true);
  const [bothFound, setBothFound] = useState<{ A: Doc; B: Doc } | null>(null);
  const keys = (Object.keys(docs) as DocKey[]).filter((k) => docs[k]);
  const label = (k: DocKey) => (k === 'one' ? 'Timetable' : `Week ${k}`);
  const oldFor = (k: DocKey) => existing.filter((t) => t.kind === 'regular' && t.active && (t.week ?? null) === (k === 'one' ? null : k) && (!t.valid_to || t.valid_to >= validFrom));

  const toDocs = async (doc: LoadedDoc, resourceId: string | null) => {
    setWorking({ msg: 'Reading your document…', pct: 0 });
    try {
      const r = await importTimetable(doc, active, (msg, pct) => setWorking((w) => ({ msg, pct: pct ?? w?.pct ?? 0 })));
      const dr: TimetableDraft = r.draft ?? { columns: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], rows: [{ id: uid(), label: 'P1', start: null, end: null, kind: 'lesson' }], cells: [], colours: {}, issues: [], rotationGuess: 'weekdays', weekdays: [1, 2, 3, 4, 5] };
      const base = { pages: r.pages, notes: [...r.notes, ...dr.issues], rawText: r.rawText ?? '', resourceId, mode: (dr.rotationGuess === 'day_cycle' ? 'day_cycle' : 'weekdays') as Doc['mode'] };
      const split = splitBothWeeks(dr, dr.weekdays);
      const whole: Doc = { ...base, draft: { columns: dr.columns, rows: dr.rows, cells: dr.cells }, weekdays: dr.weekdays.slice(0, dr.columns.length) };
      if (!split) return { whole, split: null };
      const note = 'This document holds both Week A and Week B; it was split into two timetables. Check both.';
      const part = (w: 'A' | 'B'): Doc => ({ ...base, mode: 'weekdays', notes: [note, ...base.notes], draft: { columns: split[w].columns, rows: dr.rows, cells: split[w].cells }, weekdays: split[w].weekdays });
      return { whole, split: { A: part('A'), B: part('B') } };
    } finally {
      setWorking(null);
    }
  };
  const onFile = async (doc: LoadedDoc, resourceId: string | null) => {
    const k = step as DocKey;
    let res;
    try { res = await toDocs(doc, resourceId); } catch (e: any) { toast(e.message, 'danger'); return; }
    if (res.split && (setupAB || k === 'A')) { setDocs({ A: res.split.A, B: res.split.B }); setTab('A'); setStep('review'); return; }
    if (res.split && k === 'B') { setDocs((d) => ({ ...d, B: res.split!.B })); setTab('B'); setStep('review'); return; }
    if (res.split && k === 'one') setBothFound(res.split);
    setDocs((d) => ({ ...d, [k]: res.whole }));
    setTab(k);
    setStep(setupAB && k === 'A' ? 'B' : 'review');
  };
  const pickDesktop = async () => {
    const f: any = await api.files.pickDocument({ purpose: 'timetable' });
    if (f) await onFile({ name: f.name, mime: f.mime, bytes: b64ToBytes(f.bytes), pages: [] }, f.resource_id);
  };
  const pickWeb = async (file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const r: any = await (api.files as any).storeDocument?.({ purpose: 'timetable', name: file.name, mime: file.type, bytes });
    await onFile({ name: file.name, mime: file.type, bytes, pages: [] }, r?.resource_id ?? null);
  };
  const setDraft = (k: DocKey, draft: Draft) => setDocs((d) => ({ ...d, [k]: { ...d[k]!, draft } }));
  const allCells = keys.flatMap((k) => docs[k]!.draft.cells);
  const unmatched = [...new Set(allCells.filter((c) => c.kind === 'lesson' && !c.subject_id && c.label).map((c) => c.label))];
  const uncertain = allCells.filter((c) => c.confidence < 0.75).length;
  const mapLabel = (lbl: string, patch: Partial<TimetableCell>) => setDocs((d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v && { ...v, draft: { ...v.draft, cells: v.draft.cells.map((c) => (c.label === lbl ? { ...c, ...patch } : c)) } }])));
  const replacing = keys.some((k) => oldFor(k).length);

  const save = async () => {
    if (uncertain && !(await confirm({ title: `${uncertain} cell(s) are still marked uncertain`, message: 'Click a highlighted cell and press Done to confirm it, or save anyway — you can edit the timetable at any time.', confirmLabel: 'Save anyway' }))) return;
    try {
      for (const k of keys) {
        const doc = docs[k]!;
        const old = oldFor(k);
        await db.create('timetables', {
          name: `${year?.name ?? ''} ${label(k)}`.trim(), kind: 'regular', columns: doc.draft.columns, rows: doc.draft.rows,
          cells: doc.draft.cells.map((c) => ({ ...c, confidence: Math.max(c.confidence, 0.75) })),
          rotation: { mode: doc.mode, weekdays: doc.weekdays, anchor_date: doc.mode === 'day_cycle' ? today : null, cycle_length: doc.draft.columns.length, skip_dates: [] },
          valid_from: old.length ? validFrom : null, source_resource_id: doc.resourceId, confirmed: true, import_notes: doc.notes.join('\n'),
          week: k === 'one' ? null : k,
        });
        // Older versions are kept for history: they end the day before instead of being deleted.
        if (replace) for (const o of old) await db.update('timetables', o.id, { valid_to: addDays(validFrom, -1) });
      }
      if (year && keys.some((k) => k !== 'one')) {
        const s = weekScheduleSchema.parse(year.schedule ?? {});
        // Setup: the student said which week this is; the reference date is this Monday. Adding one week to a year
        // without a rotation turns it on with that week as the current one (correctable on the Timetable page).
        if (setupAB) await db.update('academic_years', year.id, { schedule: { ...s, mode: 'ab', reference_monday: thisMonday, reference_week: current, overrides: s.overrides.filter((o) => startOfWeek(o.week_start, true) < thisMonday) } });
        else if (s.mode !== 'ab') await db.update('academic_years', year.id, { schedule: { ...s, mode: 'ab', reference_monday: thisMonday, reference_week: keys[0] as 'A' | 'B' } });
      }
      toast('Timetable saved');
      onDone();
    } catch (e: any) {
      toast('Could not save: ' + e.message, 'danger');
    }
  };

  const title = target === 'setup' ? 'Set up your timetable' : target === 'every' ? 'Replace timetable' : `${oldFor(target).length ? 'Replace' : 'Add'} Week ${target}`;
  const stepsAB = ['Week A', 'Week B', 'Review', 'This week'];
  const stepIdx = { kind: -1, A: 0, B: 1, one: 0, review: 2, current: 3 }[step];
  return (
    <div>
      <PageHeader title={title} subtitle="Your document is read on this device. Nothing is saved until you confirm." actions={<Button variant="ghost" onClick={onDone}>Cancel</Button>} />
      {setupAB && <div className="flex gap-2 mb-3 text-[12px]" aria-label="Steps">{stepsAB.map((s, i) => <span key={s} className={cx('chip border', i === stepIdx ? 'border-accent text-accent font-semibold' : i < stepIdx ? 'border-line text-muted' : 'border-line text-subtle')}>{i + 1}. {s}</span>)}</div>}
      {working ? (
        <Card><div className="py-14 text-center"><Loader2 className="animate-spin mx-auto mb-3 text-accent" /><div className="text-[13.5px]">{working.msg}</div><div className="w-64 mx-auto mt-3 h-1.5 bg-hover rounded-full"><div className="h-full bg-accent rounded-full transition-all" style={{ width: `${working.pct}%` }} /></div><div className="text-[12px] text-subtle mt-3">OCR runs on this device and can take 10–30 seconds.</div></div></Card>
      ) : step === 'kind' ? (
        <Card>
          <div className="py-6 text-center">
            <div className="font-semibold mb-4">Does your school alternate Week A and Week B?</div>
            <div className="flex flex-wrap justify-center gap-3">
              <Button variant="primary" onClick={() => (setSetupAB(true), setStep('A'))}>Yes — Week A and Week B</Button>
              <Button onClick={() => setStep('one')}>No — the same timetable every week</Button>
            </div>
            <div className="text-[12px] text-subtle mt-4 max-w-md mx-auto">If one document holds both weeks, choose Week A/B and upload it once: it is split automatically.</div>
          </div>
        </Card>
      ) : step === 'A' || step === 'B' || step === 'one' ? (
        <Card>
          <div className="text-center py-10">
            <Upload size={28} className="mx-auto text-accent mb-3" />
            <div className="font-semibold">{step === 'one' ? 'Choose your timetable' : `Upload Week ${step}`}</div>
            <div className="text-[13px] text-muted mt-1 mb-5">PDF, screenshot or photo (PNG/JPG/WebP), Excel, CSV or Word. The original is kept privately with the timetable.{step === 'A' && setupAB ? ' A document with both weeks is fine too.' : ''}</div>
            {api.platform === 'desktop' ? <Button variant="primary" icon={Upload} onClick={pickDesktop}>Choose file…</Button> : <><input ref={fileRef} type="file" accept="image/*,.pdf,.csv,.xlsx,.docx" className="hidden" onChange={(e) => e.target.files?.[0] && pickWeb(e.target.files[0])} /><Button variant="primary" icon={Upload} onClick={() => fileRef.current?.click()}>Choose from Files, Photos or camera</Button></>}
            {setupAB && step === 'B' && <div className="mt-4"><Button size="sm" variant="ghost" onClick={() => setStep('review')}>Skip — add Week B later</Button></div>}
            <div className="text-[12px] text-subtle mt-6 max-w-md mx-auto">A straight screenshot from your school portal works best. Photos should be flat and in good light.</div>
          </div>
        </Card>
      ) : step === 'current' ? (
        <Card>
          <div className="py-6 text-center">
            <div className="font-semibold">Which week is this week ({format(parseISO(thisMonday), 'd MMM')} – {format(parseISO(addDays(thisMonday, 4)), 'd MMM')})?</div>
            <div className="text-[12.5px] text-muted mt-1 mb-4">From then on the weeks switch automatically every Monday. You can correct it any time on the Timetable page.</div>
            <div className="flex justify-center gap-2">{(['A', 'B'] as const).map((w) => <button key={w} type="button" aria-pressed={current === w} onClick={() => setCurrent(w)} className={cx('h-10 px-6 rounded-lg border font-semibold', current === w ? 'bg-accent text-accent-ink border-accent' : 'border-line')}>Week {w}</button>)}</div>
            <div className="flex justify-center gap-2 mt-6"><Button onClick={() => setStep('review')}>Back</Button><Button variant="primary" icon={Check} onClick={save}>Finish</Button></div>
          </div>
        </Card>
      ) : (
        <div className="space-y-4">
          {keys.length > 1 && <Segmented value={tab} onChange={setTab} options={keys.map((k) => ({ value: k, label: label(k) }))} />}
          {docs[tab] && (
            <>
              {docs[tab]!.notes.length > 0 && (
                <div className="rounded-xl border border-warn/30 bg-warn/[0.06] p-3 text-[12.5px] space-y-1">
                  <div className="font-medium text-warn flex items-center gap-1.5"><AlertTriangle size={14} /> Please check</div>
                  {docs[tab]!.notes.slice(0, 12).map((n, i) => <div key={i}>• {n}</div>)}
                </div>
              )}
              {bothFound && tab === 'one' && <div className="rounded-xl border border-line bg-hover/60 p-3 text-[12.5px]">This document seems to hold Week A and Week B. <button className="text-accent font-medium" onClick={() => (setSetupAB(true), setDocs({ A: bothFound.A, B: bothFound.B }), setTab('A'), setBothFound(null))}>Use it as Week A and Week B</button></div>}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <Card title={`Original · ${label(tab)}`}>{docs[tab]!.pages[0] ? <div className="overflow-auto max-h-[70vh]"><img src={docs[tab]!.pages[0]} alt="Uploaded timetable" className="w-full" /></div> : docs[tab]!.rawText ? <pre className="text-[11.5px] whitespace-pre-wrap max-h-[60vh] overflow-auto">{docs[tab]!.rawText}</pre> : <div className="text-[13px] text-muted">Imported from a spreadsheet/document.</div>}</Card>
                <Card title={`Extracted · ${docs[tab]!.draft.cells.filter((c) => c.confidence < 0.75).length} uncertain`}><GridEditor draft={docs[tab]!.draft} setDraft={(d: Draft) => setDraft(tab, d)} subjects={active} /></Card>
              </div>
            </>
          )}
          {unmatched.length > 0 && (
            <Card title="Match subjects">
              <div className="space-y-2">
                {unmatched.map((lbl) => (
                  <div key={lbl} className="flex items-center gap-3 text-[13px]">
                    <span className="w-48 truncate font-medium">{lbl}</span>
                    <Select className="!w-56 !h-8" value="" onChange={async (e) => { let id = e.target.value; if (id === '__new') id = (await db.create('subjects', { name: lbl, lineage_id: null })).id; if (id) mapLabel(lbl, { subject_id: id }); }} aria-label={`Subject for ${lbl}`}>
                      <option value="">Choose…</option>{active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="__new">Create subject “{lbl}”</option>
                    </Select>
                    <button className="text-[12px] text-muted underline" onClick={() => mapLabel(lbl, { kind: 'other', confidence: 1 })}>Not a subject</button>
                  </div>
                ))}
              </div>
            </Card>
          )}
          <Card>
            {replacing && (
              <div className="flex flex-wrap items-end gap-3 mb-3">
                <Field label="New timetable starts on"><Input type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} /></Field>
                <Checkbox checked={replace} onChange={setReplace} label={`End the previous ${keys.map(label).join(' and ')} the day before (kept for history, not deleted)`} />
              </div>
            )}
            {!setupAB && target !== 'setup' && target !== 'every' && <div className="text-[12px] text-subtle mb-3">Week {target === 'A' ? 'B' : 'A'} is not changed.</div>}
            <div className="flex justify-end gap-2">
              <Button onClick={() => (setDocs({}), setBothFound(null), setStep(setupAB ? 'A' : target === 'setup' ? 'one' : target === 'every' ? 'one' : target))}>Start over</Button>
              {setupAB ? <Button variant="primary" onClick={() => setStep('current')}>Continue</Button> : <Button variant="primary" icon={Check} onClick={save}>Confirm and save</Button>}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
export { slotKey, useAllTable, matchSubject };
