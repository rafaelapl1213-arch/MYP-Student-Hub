import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Plus, Download, Upload, CalendarDays, Repeat, Clock, FileSearch, Maximize2, Minimize2 } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Button, IconButton, PageHeader, Segmented, cx, useDialogs, Modal, Empty } from '../components/ui';
import { useEditors } from '../components/editors';
import { useNav } from '../lib/nav';
import { useNow, useSettings, useSubjects, useTable, useYear, saveSettings , useDayEvents } from '../lib/store';
import { TimeBlockEditor } from '../components/TimeBlockEditor';
import { blockOccurrences, editOccurrence } from '../../shared/blocks';
import { lessonsForDate } from '../../shared/timetable';
import { Field, Input } from '../components/ui';
import { api, db } from '../lib/api';
import { addDays, startOfWeek, wallMinutes, minutesToWall, timeToMinutes } from '../../shared/dates';
import { expandRecurring } from '../../shared/recurrence';
import { isMeetingKind } from '../../shared/schema';
import { itemColor, eventCategory, reminderOccurrences } from '../../shared/records';
import { useItemSheet } from '../components/ItemSheet';
import { fmtMonth, fmtDayLong } from '../lib/format';
import type { IcsItem } from '../../shared/ics';

/* ---------------- Month grid (shared with Assignments → Calendar view) ---------------- */
export function MonthGrid({ renderDay, onDropDay, onClickDay, month: monthProp, onMonth }: { renderDay: (day: string) => ReactNode; onDropDay?: (day: string, data: string) => void; onClickDay?: (day: string) => void; month?: string; onMonth?: (m: string) => void }) {
  const { today } = useNow();
  const monday = useSettings().appearance.week_starts_monday;
  const [own, setOwn] = useState(today.slice(0, 7) + '-01');
  const month = monthProp ?? own;
  const setMonth = onMonth ?? setOwn;
  const [over, setOver] = useState<string | null>(null);
  const start = startOfWeek(month, monday);
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const heads = Array.from({ length: 7 }, (_, i) => format(parseISO(addDays(start, i)), 'EEE'));
  const shift = (n: number) => {
    const d = parseISO(month);
    d.setMonth(d.getMonth() + n);
    setMonth(format(d, 'yyyy-MM') + '-01');
  };
  return (
    <div className="card overflow-hidden">
      {!monthProp && (
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-line">
          <div className="font-semibold text-[14px]">{fmtMonth(month)}</div>
          <div className="flex items-center gap-1">
            <IconButton icon={ChevronLeft} label="Previous month" onClick={() => shift(-1)} />
            <Button size="sm" onClick={() => setMonth(today.slice(0, 7) + '-01')}>Today</Button>
            <IconButton icon={ChevronRight} label="Next month" onClick={() => shift(1)} />
          </div>
        </div>
      )}
      <div className="grid grid-cols-7 border-b border-line">
        {heads.map((h) => (
          <div key={h} className="text-[11px] font-semibold uppercase tracking-wider text-subtle px-2 py-1.5">{h}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 grid-rows-6">
        {days.map((day) => {
          const inMonth = day.slice(0, 7) === month.slice(0, 7);
          return (
            <div
              key={day}
              onClick={() => onClickDay?.(day)}
              onDragOver={(e) => (e.preventDefault(), setOver(day))}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                onDropDay?.(day, e.dataTransfer.getData('text/plain'));
              }}
              className={cx('min-h-[104px] border-r border-b border-line p-1.5 space-y-0.5 cursor-default transition-colors', !inMonth && 'bg-elev/60', over === day && 'bg-accent-soft')}
            >
              <div className={cx('text-[12px] tabular w-6 h-6 flex items-center justify-center rounded-full mb-0.5', day === today ? 'bg-accent text-accent-ink font-semibold' : inMonth ? 'text-ink' : 'text-subtle')}>{+day.slice(8)}</div>
              {renderDay(day)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface Block {
  id: string;
  seriesId: string;
  kind: 'event' | 'session' | 'exam' | 'reminder' | 'block' | 'catchup';
  title: string;
  start: string;
  end: string;
  color: string;
  recurring: boolean;
  allDay?: boolean;
  status?: string;
  /** time blocks: the series date of this occurrence and its availability */
  seriesDate?: string;
  availability?: string;
}

const HOUR = 46;

export function CalendarPage() {
  const { route } = useNav();
  const { today, wall } = useNow();
  const settings = useSettings();
  const events = useTable('events');
  const dayEvents = useDayEvents();
  const sessions = useTable('study_sessions');
  const assignments = useTable('assignments');
  const exams = useTable('exams');
  const reminders = useTable('reminders');
  const { get } = useSubjects();
  const sheet = useItemSheet();
  const ed = useEditors();
  const { navigate } = useNav();
  const { toast, confirm } = useDialogs();
  const [view, setView] = useState<'month' | 'week' | 'day' | 'agenda'>((route.params.view as any) ?? 'week');
  const [anchor, setAnchor] = useState(route.params.date ?? today);
  const [importing, setImporting] = useState<{ items: IcsItem[]; skipped: number } | null>(null);
  const timeBlocks = useTable('time_blocks');
  const timetables = useTable('timetables');
  const { year } = useYear();
  const schedule = year?.schedule ?? null;
  const [blockEdit, setBlockEdit] = useState<null | { id?: string; occurrence?: { seriesDate: string; date: string; start: string; end: string }; draft?: { date: string; start: string; end: string } }>(null);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [fullDay, setFullDay] = useState(false);
  const [sel, setSel] = useState<null | { d: string; a: number; b: number }>(null);
  const [newAt, setNewAt] = useState<null | { date: string; start: string; end: string }>(null);
  const [scopeAsk, setScopeAsk] = useState<null | { b: Block; start: string; end: string }>(null);
  const cal = settings.calendar;
  const scrollRef = useRef<HTMLDivElement>(null);

  const monday = settings.appearance.week_starts_monday;
  const rangeStart = view === 'month' ? startOfWeek(anchor.slice(0, 7) + '-01', monday) : view === 'week' ? startOfWeek(anchor, monday) : anchor;
  const rangeDays = view === 'month' ? 42 : view === 'week' ? 7 : view === 'day' ? 1 : 30;
  const rangeEnd = addDays(rangeStart, rangeDays);

  const blocks = useMemo<Block[]>(() => {
    const out: Block[] = [];
    for (const e of expandRecurring(events.filter((x) => !x.converted_to), `${rangeStart}T00:00`, `${rangeEnd}T00:00`))
      out.push({ id: e.id, seriesId: e.occurrence_of, kind: 'event', title: (isMeetingKind(e.kind) ? '● ' : '') + e.title, start: e.start, end: e.end, color: e.kind === 'test' ? '#dc2626' : itemColor(eventCategory(e)), recurring: e.recurrence !== 'none', allDay: e.all_day, status: e.status === 'cancelled' ? 'cancelled' : undefined });
    for (const r of reminders.filter((x) => !x.converted_to && x.status !== 'dismissed'))
      for (const at of reminderOccurrences(r, rangeStart, addDays(rangeEnd, -1)))
        out.push({ id: `${r.id}:${at}`, seriesId: r.id, kind: 'reminder', title: '⏰ ' + r.title, start: at, end: minutesToWall(wallMinutes(at) + 15), color: itemColor('reminder'), recurring: r.repeat !== 'none', status: r.status === 'done' ? 'completed' : undefined });
    for (const s of expandRecurring(sessions.filter((x) => x.status !== 'cancelled'), `${rangeStart}T00:00`, `${rangeEnd}T00:00`))
      out.push({ id: s.id, seriesId: s.occurrence_of, kind: 'session', title: s.title, start: s.start, end: s.end, color: get(s.subject_id)?.color ?? '#6366f1', recurring: s.recurrence !== 'none', status: s.status });
    for (const o of blockOccurrences(timeBlocks, rangeStart, rangeEnd, schedule, dayEvents))
      out.push({ id: o.id, seriesId: o.seriesId, kind: 'block', title: o.title, start: o.start, end: o.end, color: o.color, recurring: o.recurring, seriesDate: o.seriesDate, availability: o.availability });
    for (const x of exams.filter((x) => x.date >= rangeStart && x.date < rangeEnd)) {
      const st = `${x.date}T${x.time ?? '09:00'}`;
      out.push({ id: x.id, seriesId: x.id, kind: 'exam', title: 'Exam: ' + x.title, start: st, end: minutesToWall(wallMinutes(st) + (x.duration_minutes || 60)), color: '#dc2626', recurring: false, allDay: !x.time });
    }
    // A timed catch-up sits at its own time (lunch, after school), coloured by its own classification.
    for (const a of assignments.filter((a) => a.catch_up && a.start_time && a.due_date && a.due_date >= rangeStart && a.due_date < rangeEnd && !a.archived && !a.converted_to)) {
      const st = `${a.due_date}T${a.start_time}`;
      out.push({ id: a.id, seriesId: a.id, kind: 'catchup', title: 'Catch-up: ' + a.title, start: st, end: minutesToWall(wallMinutes(st) + (a.duration_minutes || 45)), color: itemColor('assessment', a.classification), recurring: false, status: a.status === 'done' || a.status === 'graded' ? 'completed' : undefined });
    }
    return out.sort((a, b) => a.start.localeCompare(b.start));
  }, [events, sessions, exams, reminders, timeBlocks, assignments, schedule, rangeStart, rangeEnd, get]);
  // An exam linked to an assessment shows once (as the exam), not twice.
  const linkedToExam = new Set(exams.map((x) => x.assignment_id).filter(Boolean));
  const deadlines = assignments.filter((a) => !a.archived && !a.converted_to && a.due_date && a.due_date >= rangeStart && a.due_date < rangeEnd && !linkedToExam.has(a.id) && !(a.catch_up && a.start_time));

  // Visible hours: the student's weekday/weekend range (remembered), or the full day on request.
  const isWeekend = (d: string) => [0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay());
  const shownDays = Array.from({ length: view === 'day' ? 1 : 7 }, (_, i) => addDays(rangeStart, i));
  const startMin = fullDay ? 0 : Math.floor(Math.min(...shownDays.map((d) => timeToMinutes(isWeekend(d) ? cal.weekend_start : cal.weekday_start))) / 60) * 60;
  const endMin = fullDay ? 1440 : Math.min(1440, Math.ceil(Math.max(...shownDays.map((d) => { const e = timeToMinutes(isWeekend(d) ? cal.weekend_end : cal.weekday_end); return e === 0 ? 1440 : e; })) / 60) * 60);
  const dayMin = (w: string, d: string) => wallMinutes(w) - wallMinutes(`${d}T00:00`);
  const outside = (view === 'week' || view === 'day') && !fullDay ? blocks.filter((b) => !b.allDay && shownDays.includes(b.start.slice(0, 10)) && (dayMin(b.start, b.start.slice(0, 10)) < startMin || dayMin(b.end, b.start.slice(0, 10)) > endMin)).length : 0;
  const schoolBand = (d: string) => {
    const ls = lessonsForDate(timetables, d, dayEvents, schedule).filter((l) => l.start && l.end);
    return ls.length ? { start: Math.min(...ls.map((l) => timeToMinutes(l.start!))), end: Math.max(...ls.map((l) => timeToMinutes(l.end!))) } : null;
  };
  const yFor = (min: number) => ((min - startMin) / 60) * HOUR;
  const minFor = (clientY: number, el: HTMLElement) => Math.max(startMin, Math.min(endMin - 15, startMin + Math.round((((clientY - el.getBoundingClientRect().top) / HOUR) * 60) / 15) * 15));
  const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

  useEffect(() => {
    if ((view === 'week' || view === 'day') && scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [view, startMin]);

  const openBlock = (b: Block) => {
    if (b.kind === 'event') {
      const e = events.find((x) => x.id === b.seriesId);
      if (e) ed.open({ kind: 'event', initial: e });
    } else if (b.kind === 'session') {
      const s = sessions.find((x) => x.id === b.seriesId);
      if (s) ed.open({ kind: 'session', initial: s });
    } else if (b.kind === 'reminder') sheet.open({ table: 'reminders', id: b.seriesId });
    else if (b.kind === 'catchup') sheet.open({ table: 'assignments', id: b.seriesId });
    else if (b.kind === 'block') setBlockEdit({ id: b.seriesId, occurrence: { seriesDate: b.seriesDate!, date: b.start.slice(0, 10), start: b.start.slice(11), end: b.end.slice(11) } });
    else navigate('revision', { exam: b.seriesId });
  };

  const moveBlock = async (data: string, newStart: string) => {
    const [kind, id] = data.split('|');
    if (kind === 'a') {
      await db.update('assignments', id, { due_date: newStart.slice(0, 10) });
      return toast('Due date moved');
    }
    const b = blocks.find((x) => x.id === id);
    if (!b) return;
    if (b.kind === 'block') {
      const dur = wallMinutes(b.end) - wallMinutes(b.start);
      return retimeBlock(b, newStart, minutesToWall(wallMinutes(newStart) + dur));
    }
    if (b.recurring) return toast('This repeats — open it to change the whole series.', 'info');
    if (b.kind === 'catchup') {
      await db.update('assignments', id, { due_date: newStart.slice(0, 10), start_time: newStart.slice(11) });
      return toast(`Catch-up moved to ${format(parseISO(newStart), 'EEE d MMM, HH:mm')}`);
    }
    if (b.kind === 'exam') {
      await db.update('exams', id, { date: newStart.slice(0, 10), time: newStart.slice(11) });
      return toast('Exam moved');
    }
    const dur = wallMinutes(b.end) - wallMinutes(b.start);
    const end = minutesToWall(wallMinutes(newStart) + dur);
    await db.update(b.kind === 'event' ? 'events' : 'study_sessions', id, { start: newStart, end } as any);
    toast(`Moved to ${format(parseISO(newStart), 'EEE d MMM, HH:mm')}`);
  };

  /** Move/resize a time block; a repeating one asks whether it is this occurrence or the whole series. */
  const retimeBlock = async (b: Block, start: string, end: string, scope?: 'one' | 'series') => {
    const tb = timeBlocks.find((x) => x.id === b.seriesId);
    if (!tb) return;
    if (tb.repeat !== 'none' && !scope) return setScopeAsk({ b, start, end });
    if (tb.repeat !== 'none' && scope === 'one') await db.update('time_blocks', tb.id, editOccurrence(tb, b.seriesDate!, { date: start.slice(0, 10), start_time: start.slice(11), end_time: end.slice(11) }));
    else await db.update('time_blocks', tb.id, { start_time: start.slice(11), end_time: end.slice(11), ...(tb.repeat === 'none' ? { start_date: start.slice(0, 10) } : {}) });
    toast(scope === 'one' ? 'This occurrence changed' : 'Saved');
  };
  /** Resize from the bottom edge (time blocks, and one-off events and study sessions). */
  const startResize = (e: React.PointerEvent, b: Block, d: string, col: HTMLElement) => {
    e.stopPropagation();
    e.preventDefault();
    const move = (ev: PointerEvent) => { const m = minFor(ev.clientY, col); (e.target as HTMLElement).parentElement!.style.height = `${Math.max(18, yFor(m) - yFor(dayMin(b.start, d)))}px`; };
    const up = async (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const m = Math.max(dayMin(b.start, d) + 15, minFor(ev.clientY, col));
      const end = `${d}T${hhmm(m)}`;
      if (b.kind === 'block') return retimeBlock(b, b.start, end);
      if (b.recurring) return toast('This repeats — open it to change the whole series.', 'info');
      await db.update(b.kind === 'event' ? 'events' : 'study_sessions', b.id, { end } as any);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const step = (n: number) => {
    if (view === 'month') {
      const d = parseISO(anchor);
      d.setDate(1);
      d.setMonth(d.getMonth() + n);
      setAnchor(format(d, 'yyyy-MM-dd'));
    } else setAnchor(addDays(anchor, n * (view === 'week' ? 7 : view === 'day' ? 1 : 30)));
  };
  const title = view === 'month' ? fmtMonth(anchor) : view === 'week' ? `${format(parseISO(rangeStart), 'd MMM')} – ${format(parseISO(addDays(rangeStart, 6)), 'd MMM yyyy')}` : view === 'day' ? fmtDayLong(anchor) : `From ${format(parseISO(anchor), 'd MMM yyyy')}`;

  const exportIcs = async () => {
    const items: IcsItem[] = [
      ...events.map((e) => ({ uid: 'evt-' + e.id, title: e.title, start: e.start, end: e.end, allDay: e.all_day, description: e.notes, location: e.location, weekly: e.recurrence === 'weekly', until: e.recurrence_until })),
      ...sessions.filter((s) => s.status === 'planned' || s.status === 'completed').map((s) => ({ uid: 'ses-' + s.id, title: 'Study: ' + s.title, start: s.start, end: s.end, description: s.reason, weekly: s.recurrence === 'weekly', until: s.recurrence_until })),
      ...assignments.filter((a) => a.due_date && !a.archived).map((a) => ({ uid: 'asg-' + a.id, title: `Due: ${a.title}`, start: `${a.due_date}T${a.due_time ?? '00:00'}`, end: `${a.due_date}T${a.due_time ?? '23:59'}`, allDay: !a.due_time, description: a.description })),
      ...exams.map((x) => ({ uid: 'exm-' + x.id, title: 'Exam: ' + x.title, start: `${x.date}T${x.time ?? '00:00'}`, end: x.time ? minutesToWall(wallMinutes(`${x.date}T${x.time}`) + x.duration_minutes) : `${x.date}T23:59`, allDay: !x.time, location: x.location })),
    ];
    try {
      const f = await api.ics.export(items);
      if (f) toast('Calendar exported');
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  const importIcs = async () => {
    try {
      const r = await api.ics.pick();
      if (r) setImporting(r as any);
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  const confirmImport = async () => {
    if (!importing) return;
    const existing = new Set(events.map((e) => e.title + e.start));
    const fresh = importing.items.filter((i) => !existing.has(i.title + i.start));
    await db.createMany(
      'events',
      fresh.map((i) => ({ title: i.title || 'Untitled', start: i.start, end: i.end < i.start ? i.start : i.end, all_day: !!i.allDay, location: i.location ?? '', notes: i.description ?? '', recurrence: i.weekly ? 'weekly' : 'none', recurrence_until: i.until ?? null, kind: 'event' })),
    );
    toast(`Imported ${fresh.length} event${fresh.length === 1 ? '' : 's'}${importing.items.length - fresh.length ? ` (${importing.items.length - fresh.length} duplicates skipped)` : ''}`);
    setImporting(null);
  };

  const days = Array.from({ length: view === 'day' ? 1 : 7 }, (_, i) => addDays(rangeStart, i));
  const nowMin = wallMinutes(wall) - wallMinutes(`${today}T00:00`);

  return (
    <div>
      <PageHeader
        title="Calendar"
        subtitle={title}
        actions={
          <>
            <Button icon={FileSearch} size="sm" variant="ghost" onClick={() => navigate('timetable', { examImport: '1' })}>Import exam timetable</Button>
            <Button icon={Upload} size="sm" variant="ghost" onClick={importIcs}>Import .ics</Button>
            <Button icon={Download} size="sm" variant="ghost" onClick={exportIcs}>Export .ics</Button>
            <Segmented value={view} onChange={setView} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'agenda', label: 'Agenda' }]} />
            <div className="flex items-center">
              <IconButton icon={ChevronLeft} label="Previous" onClick={() => step(-1)} />
              <Button size="sm" onClick={() => setAnchor(today)}>Today</Button>
              <IconButton icon={ChevronRight} label="Next" onClick={() => step(1)} />
            </div>
            <Button icon={Clock} onClick={() => setBlockEdit({ draft: { date: anchor, start: '16:00', end: '17:00' } })}>Time block</Button>
            <Button variant="primary" icon={Plus} onClick={() => ed.open({ kind: 'event', initial: { start: `${anchor}T16:00`, end: `${anchor}T17:00` } })}>Event</Button>
          </>
        }
      />

      {view === 'month' && (
        <MonthGrid
          month={anchor.slice(0, 7) + '-01'}
          onMonth={(m) => setAnchor(m)}
          onClickDay={(day) => (setAnchor(day), setView('day'))}
          onDropDay={(day, data) => {
            const [kind, id] = data.split('|');
            const b = blocks.find((x) => x.id === id);
            moveBlock(data, `${day}T${kind === 'a' ? '00:00' : b?.start.slice(11) ?? '09:00'}`);
          }}
          renderDay={(day) => (
            <>
              {deadlines.filter((a) => a.due_date === day).map((a) => (
                <div key={a.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', 'a|' + a.id)} onClick={(e) => (e.stopPropagation(), navigate('assignment', { id: a.id }))} className={cx('text-[11px] px-1.5 py-0.5 rounded truncate cursor-pointer font-medium', a.status === 'done' ? 'line-through text-subtle bg-hover' : 'bg-warn/15 text-ink')} title={'Due: ' + a.title}>
                  ⚑ {a.catch_up ? `Catch-up ${a.start_time ?? ''}: ` : ''}{a.title}
                </div>
              ))}
              {blocks.filter((b) => b.start.slice(0, 10) === day).slice(0, 4).map((b) => (
                <div key={b.id} draggable={!b.recurring && b.kind !== 'reminder'} onDragStart={(e) => e.dataTransfer.setData('text/plain', 'b|' + b.id)} onClick={(e) => (e.stopPropagation(), openBlock(b))} className="text-[11px] px-1.5 py-0.5 rounded truncate cursor-pointer hover:brightness-95" style={{ background: b.color + '1f', color: b.color }} title={b.title}>
                  {!b.allDay && <span className="tabular opacity-80">{b.start.slice(11)} </span>}
                  {b.title}
                </div>
              ))}
              {blocks.filter((b) => b.start.slice(0, 10) === day).length > 4 && <div className="text-[11px] text-subtle px-1">+ more</div>}
            </>
          )}
        />
      )}

      {(view === 'week' || view === 'day') && (
        <div className="flex items-center gap-2 mb-2 text-[12px] text-muted">
          <span>Showing {fullDay ? 'the whole day' : `${hhmm(startMin)}–${hhmm(endMin === 1440 ? 0 : endMin).replace(/^00:00$/, '24:00')}`}</span>
          {outside > 0 && <button className="text-warn font-medium" onClick={() => setFullDay(true)} data-testid="outside-hours">{outside} item{outside === 1 ? '' : 's'} outside these hours — show</button>}
          <Button size="sm" variant="ghost" icon={fullDay ? Minimize2 : Maximize2} onClick={() => setFullDay(!fullDay)}>{fullDay ? 'My hours' : 'Full day'}</Button>
          <Button size="sm" variant="ghost" icon={Clock} onClick={() => setHoursOpen(true)}>Hours</Button>
          <span className="ml-auto hidden sm:inline">Drag on an empty time to add something</span>
        </div>
      )}
      {(view === 'week' || view === 'day') && (
        <div className="card overflow-hidden">
          <div className="grid border-b border-line" style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))` }}>
            <div />
            {days.map((d) => (
              <button key={d} onClick={() => (setAnchor(d), setView('day'))} className="px-2 py-2 text-left border-l border-line hover:bg-hover">
                <div className="text-[11px] uppercase font-semibold text-subtle">{format(parseISO(d), 'EEE')}</div>
                <div className={cx('text-[17px] font-semibold tabular', d === today && 'text-accent')}>{+d.slice(8)}</div>
              </button>
            ))}
          </div>
          <div className="grid border-b border-line bg-elev/50" style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))` }}>
            <div className="text-[10.5px] text-subtle px-2 py-1.5">all day</div>
            {days.map((d) => (
              <div key={d} className="border-l border-line p-1 space-y-0.5 min-h-[30px]" onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), moveBlock(e.dataTransfer.getData('text/plain'), `${d}T00:00`))}>
                {deadlines.filter((a) => a.due_date === d).map((a) => (
                  <div key={a.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', 'a|' + a.id)} onClick={() => navigate('assignment', { id: a.id })} className={cx('text-[11px] px-1.5 py-0.5 rounded truncate cursor-pointer', a.status === 'done' ? 'line-through text-subtle bg-hover' : 'bg-warn/15')} style={{ borderLeft: `2px solid ${get(a.subject_id)?.color ?? 'rgb(var(--warn))'}` }}>
                    {a.catch_up ? `Catch-up${a.start_time ? ' ' + a.start_time : ''}` : `Due${a.due_time ? ' ' + a.due_time : ''}`}: {a.title}
                  </div>
                ))}
                {blocks.filter((b) => b.allDay && b.start.slice(0, 10) === d).map((b) => (
                  <div key={b.id} onClick={() => openBlock(b)} className="text-[11px] px-1.5 py-0.5 rounded truncate cursor-pointer" style={{ background: b.color + '22', color: b.color }}>{b.title}</div>
                ))}
              </div>
            ))}
          </div>
          <div ref={scrollRef} className="overflow-y-auto relative" style={{ height: 'calc(100vh - 262px)', minHeight: 360 }}>
            <div className="grid relative" style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))`, height: ((endMin - startMin) / 60) * HOUR }}>
              <div className="relative">
                {Array.from({ length: (endMin - startMin) / 60 }, (_, i) => startMin / 60 + i).map((h) => (
                  <div key={h} className="absolute right-2 text-[10.5px] text-subtle tabular -translate-y-1/2" style={{ top: yFor(h * 60) }}>{h * 60 !== startMin ? `${String(h).padStart(2, '0')}:00` : ''}</div>
                ))}
              </div>
              {days.map((d) => {
                // Overnight blocks (e.g. sleep) are drawn on each day they cover.
                const dayBlocks = layout(blocks.filter((b) => !b.allDay && (b.start.slice(0, 10) === d || (b.kind === 'block' && b.end.slice(0, 10) === d && b.start.slice(0, 10) < d))).map((b) => (b.start.slice(0, 10) < d ? { ...b, start: `${d}T00:00` } : b.end.slice(0, 10) > d ? { ...b, end: `${d}T23:59` } : b)));
                const school = schoolBand(d);
                const wake = timeToMinutes(cal.wake), bed = timeToMinutes(cal.bed);
                return (
                  <div
                    key={d}
                    className="relative border-l border-line select-none"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      moveBlock(e.dataTransfer.getData('text/plain'), `${d}T${hhmm(minFor(e.clientY, e.currentTarget as HTMLElement))}`);
                    }}
                    onPointerDown={(e) => {
                      if (e.button !== 0 || (e.target as HTMLElement) !== e.currentTarget && !(e.target as HTMLElement).dataset.bg) return;
                      const m = minFor(e.clientY, e.currentTarget as HTMLElement);
                      setSel({ d, a: m, b: m + 30 });
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={(e) => { if (sel && sel.d === d) { const m = minFor(e.clientY, e.currentTarget as HTMLElement); setSel({ ...sel, b: Math.max(sel.a + 15, m + 15) }); } }}
                    onPointerUp={() => { if (sel && sel.d === d) { setNewAt({ date: d, start: hhmm(sel.a), end: hhmm(Math.min(1439, sel.b)) }); setSel(null); } }}
                    data-testid={`cal-day-${d}`}
                    title="Click or drag on an empty time to add a time block, study session or event"
                  >
                    {Array.from({ length: (endMin - startMin) / 60 }, (_, i) => startMin + i * 60).map((m) => (
                      <div key={m} data-bg="1" className="absolute left-0 right-0 border-t border-line/70" style={{ top: yFor(m) }} />
                    ))}
                    {/* asleep (before wake-up / after bedtime) */}
                    {bed > wake && wake > startMin && <div data-bg="1" className="absolute left-0 right-0 bg-hover/70" style={{ top: 0, height: yFor(Math.min(wake, endMin)) }} title={`Before ${cal.wake} (wake-up)`} />}
                    {bed > wake && bed < endMin && <div data-bg="1" className="absolute left-0 right-0 bg-hover/70" style={{ top: yFor(Math.max(bed, startMin)), height: yFor(endMin) - yFor(Math.max(bed, startMin)) }} title={`After ${cal.bed} (bedtime)`} />}
                    {school && <div data-bg="1" className="absolute left-0 right-0 bg-line/40 border-l-2 border-line" style={{ top: yFor(Math.max(school.start, startMin)), height: Math.max(0, yFor(Math.min(school.end, endMin)) - yFor(Math.max(school.start, startMin))) }} title="School (from your timetable)"><span data-bg="1" className="absolute top-1 left-1.5 text-[10.5px] text-subtle font-medium">School</span></div>}
                    {settings.study.days.includes(new Date(d + 'T00:00:00Z').getUTCDay()) &&
                      (settings.study.windows[String(new Date(d + 'T00:00:00Z').getUTCDay())] ?? [settings.study.default_window]).map((w, i) => (
                        <div key={i} data-bg="1" className="absolute left-0 right-0 bg-accent/[0.04] border-l-2 border-accent/20" style={{ top: yFor(timeToMinutes(w.start)), height: ((timeToMinutes(w.end) - timeToMinutes(w.start)) / 60) * HOUR }} />
                      ))}
                    {sel && sel.d === d && <div className="absolute left-1 right-1 z-30 rounded-md bg-accent/20 border border-accent pointer-events-none text-[11px] px-1.5" style={{ top: yFor(sel.a), height: yFor(sel.b) - yFor(sel.a) }}>{hhmm(sel.a)}–{hhmm(sel.b)}</div>}
                    {d === today && nowMin >= startMin && nowMin <= endMin && <div className="absolute left-0 right-0 z-20 border-t-2 border-danger pointer-events-none" style={{ top: yFor(nowMin) }}><div className="h-2 w-2 rounded-full bg-danger -mt-[5px] -ml-1" /></div>}
                    {dayBlocks.map(({ b, col, cols }) => {
                      const top = Math.max(0, yFor(dayMin(b.start, d)));
                      const h = Math.max(18, Math.min(yFor(endMin), yFor(dayMin(b.end, d))) - top - 2);
                      if (dayMin(b.end, d) <= startMin || dayMin(b.start, d) >= endMin) return null;
                      return (
                        <div
                          key={b.id}
                          draggable={!b.recurring && b.kind !== 'reminder'}
                          onDragStart={(e) => e.dataTransfer.setData('text/plain', 'b|' + b.id)}
                          onClick={() => openBlock(b)}
                          className={cx('absolute z-10 rounded-md px-1.5 py-1 text-[11.5px] leading-tight overflow-hidden cursor-pointer border-l-[3px] hover:shadow-pop transition-shadow', b.kind === 'session' && b.status === 'completed' && 'opacity-60', b.kind === 'session' && b.status === 'missed' && 'opacity-50 line-through', b.status === 'cancelled' && 'opacity-50 line-through', b.kind === 'block' && b.availability === 'study' && 'border-dashed')}
                          style={{ top, height: h, left: `calc(${(col / cols) * 100}% + 2px)`, width: `calc(${100 / cols}% - 4px)`, background: b.color + (b.kind === 'session' ? '1a' : b.kind === 'block' ? '1c' : '26'), borderColor: b.color, color: 'rgb(var(--ink))' }}
                          title={`${b.title} (${b.start.slice(11)}–${b.end.slice(11)})`}
                          data-kind={b.kind}
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          <div className="font-medium truncate flex items-center gap-1">{b.recurring && <Repeat size={10} />}{b.title}</div>
                          {h > 30 && <div className="text-muted tabular">{b.start.slice(11)}–{b.end.slice(11)}{b.kind === 'session' ? ' · study' : b.kind === 'block' && b.availability === 'study' ? ' · available for study' : ''}</div>}
                          {(b.kind === 'block' || ((b.kind === 'event' || b.kind === 'session') && !b.recurring)) && <div className="absolute left-0 right-0 bottom-0 h-1.5 cursor-ns-resize" aria-label="Resize" onPointerDown={(e) => startResize(e, b, d, (e.currentTarget.closest('[data-testid^="cal-day-"]') as HTMLElement))} />}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {view === 'agenda' && (
        <div className="card p-2">
          {Array.from({ length: 30 }, (_, i) => addDays(anchor, i)).map((d) => {
            const items = [
              ...deadlines.filter((a) => a.due_date === d).map((a) => ({ id: a.id, time: (a.catch_up ? a.start_time : null) ?? a.due_time ?? 'all day', title: (a.catch_up ? 'Catch-up: ' : 'Due: ') + a.title, color: get(a.subject_id)?.color ?? '#d97706', run: () => navigate('assignment', { id: a.id }), done: a.status === 'done' })),
              ...blocks.filter((b) => b.start.slice(0, 10) === d).map((b) => ({ id: b.id, time: b.allDay ? 'all day' : `${b.start.slice(11)}–${b.end.slice(11)}`, title: b.title + (b.kind === 'session' ? ' (study)' : ''), color: b.color, run: () => openBlock(b), done: b.status === 'completed' })),
            ];
            if (!items.length) return null;
            return (
              <div key={d} className="flex gap-4 px-3 py-3 border-b border-line last:border-0">
                <div className="w-28 shrink-0">
                  <div className={cx('text-[13px] font-semibold', d === today && 'text-accent')}>{format(parseISO(d), 'EEE d MMM')}</div>
                  {d === today && <div className="text-[11.5px] text-accent">Today</div>}
                </div>
                <div className="flex-1 space-y-1">
                  {items.map((it) => (
                    <button key={it.id} onClick={it.run} className="w-full flex items-center gap-3 text-left px-2 py-1 rounded-md hover:bg-hover">
                      <span className="h-2 w-2 rounded-full shrink-0" style={{ background: it.color }} />
                      <span className="text-[12px] text-muted tabular w-24 shrink-0">{it.time}</span>
                      <span className={cx('text-[13px] truncate', it.done && 'line-through text-subtle')}>{it.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
          {!blocks.length && !deadlines.length && <Empty icon={CalendarDays} title="Nothing scheduled in the next 30 days" />}
        </div>
      )}

      {blockEdit && <TimeBlockEditor block={blockEdit.id ? timeBlocks.find((x) => x.id === blockEdit.id) ?? null : null} occurrence={blockEdit.occurrence} draft={blockEdit.draft} onClose={() => setBlockEdit(null)} />}
      <Modal open={!!newAt} onClose={() => setNewAt(null)} title={newAt ? `${format(parseISO(newAt.date), 'EEE d MMM')}, ${newAt.start}–${newAt.end}` : ''} width={420}>
        <div className="grid gap-2">
          <Button onClick={() => { setBlockEdit({ draft: newAt! }); setNewAt(null); }}>Time block (sport, music, family…)</Button>
          <Button onClick={() => { ed.open({ kind: 'session', initial: { start: `${newAt!.date}T${newAt!.start}`, end: `${newAt!.date}T${newAt!.end}` } }); setNewAt(null); }}>Study session</Button>
          <Button onClick={() => { ed.open({ kind: 'event', initial: { start: `${newAt!.date}T${newAt!.start}`, end: `${newAt!.date}T${newAt!.end}` } }); setNewAt(null); }}>Event or meeting</Button>
        </div>
      </Modal>
      <Modal open={!!scopeAsk} onClose={() => setScopeAsk(null)} title="Change a repeating block" width={420} footer={<><Button onClick={() => setScopeAsk(null)}>Cancel</Button><Button onClick={() => { retimeBlock(scopeAsk!.b, scopeAsk!.start, scopeAsk!.end, 'series'); setScopeAsk(null); }}>Whole series</Button><Button variant="primary" onClick={() => { retimeBlock(scopeAsk!.b, scopeAsk!.start, scopeAsk!.end, 'one'); setScopeAsk(null); }}>Only this occurrence</Button></>}>
        <p className="text-[13px]">Move “{scopeAsk?.b.title}” to {scopeAsk?.start.slice(11)}–{scopeAsk?.end.slice(11)} for this occurrence only, or for every occurrence?</p>
      </Modal>
      {hoursOpen && <HoursSettings onClose={() => setHoursOpen(false)} />}
      <Modal
        open={!!importing}
        onClose={() => setImporting(null)}
        title="Import calendar"
        footer={
          <>
            <Button onClick={() => setImporting(null)}>Cancel</Button>
            <Button variant="primary" onClick={confirmImport} disabled={!importing?.items.length}>Import {importing?.items.length} events</Button>
          </>
        }
      >
        <p className="text-[13px] text-muted mb-3">
          {importing?.items.length} events found{importing?.skipped ? `, ${importing.skipped} could not be read` : ''}. Times are converted to your time zone. Events that already exist (same title and start) are skipped.
        </p>
        <div className="max-h-72 overflow-y-auto divide-y divide-line border border-line rounded-lg">
          {importing?.items.slice(0, 200).map((i, k) => (
            <div key={k} className="px-3 py-2 text-[12.5px] flex gap-3">
              <span className="text-muted tabular w-36 shrink-0">{i.allDay ? i.start.slice(0, 10) : i.start.replace('T', ' ')}</span>
              <span className="truncate">{i.title}</span>
              {i.weekly && <Repeat size={12} className="text-subtle shrink-0" />}
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}

/** Side-by-side columns for overlapping blocks. */
function layout(bs: Block[]) {
  const out: { b: Block; col: number; cols: number }[] = [];
  let cluster: { b: Block; col: number }[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const cols = Math.max(1, ...cluster.map((c) => c.col + 1));
    cluster.forEach((c) => out.push({ ...c, cols }));
    cluster = [];
  };
  for (const b of bs) {
    const s = wallMinutes(b.start);
    if (s >= clusterEnd && cluster.length) flush();
    const used = new Set(cluster.filter((c) => wallMinutes(c.b.end) > s).map((c) => c.col));
    let col = 0;
    while (used.has(col)) col++;
    cluster.push({ b, col });
    clusterEnd = Math.max(clusterEnd, wallMinutes(b.end));
  }
  flush();
  return out;
}


/** Calendar hours and wake/bed times (remembered; the planner never schedules outside wake–bed). */
export function HoursSettings({ onClose }: { onClose: () => void }) {
  const cur = useSettings().calendar;
  const [c, setC] = useState(cur);
  const { toast } = useDialogs();
  const row = (label: string, a: keyof typeof c, b: keyof typeof c) => (
    <div className="grid grid-cols-[120px_1fr_1fr] gap-2 items-end">
      <div className="text-[13px] pb-2">{label}</div>
      <Field label="From"><Input type="time" value={c[a]} onChange={(e) => setC({ ...c, [a]: e.target.value })} /></Field>
      <Field label="To"><Input type="time" value={c[b]} onChange={(e) => setC({ ...c, [b]: e.target.value })} /></Field>
    </div>
  );
  return (
    <Modal open onClose={onClose} title="Calendar hours" width={480} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => { await saveSettings({ calendar: c }); toast('Saved'); onClose(); }}>Save</Button></>}>
      <div className="space-y-3">
        {row('Weekdays', 'weekday_start', 'weekday_end')}
        {row('Weekends', 'weekend_start', 'weekend_end')}
        {row('Awake', 'wake', 'bed')}
        <div className="text-[12px] text-subtle">The calendar shows these hours; “Full day” shows all 24 hours for now. Study sessions are never suggested before wake-up or after bedtime.</div>
      </div>
    </Modal>
  );
}
