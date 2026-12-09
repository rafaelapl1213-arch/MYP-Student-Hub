import { useEffect, useMemo, useState, lazy, Suspense } from 'react';
import { Play, Pause, Square, RotateCcw, Plus, Timer as TimerIcon, Hourglass, Repeat, Trash2, Pencil, BookCheck, Layers, Clock, Volume2, VolumeX } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Button, Card, Empty, Field, Input, Modal, PageHeader, Segmented, Select, SubjectDot, Textarea, cx, useDialogs, Badge, Progress, IconButton } from '../components/ui';
import { SubjectSelect } from '../components/editors';
import { useNav } from '../lib/nav';
import { api, db } from '../lib/api';
import { useNow, useSettings, useSubjects, useTable, saveSettings } from '../lib/store';
import { elapsedMs, remainingMs } from '../../shared/studytimer';
import type { Timer } from '../../shared/schema';
import { addDays, humanDuration, relativeDay, startOfWeek, wallMinutes } from '../../shared/dates';
import { currentPeriods } from '../../shared/periods';
import { playSound, stopSound, BUILTIN_SOUNDS, onSoundChange, isSoundPlaying } from '../lib/sound';

const Revision = lazy(() => import('./Revision').then((m) => ({ default: m.Revision })));

export function useTimer() {
  const [t, setT] = useState<Timer | null>(null);
  useEffect(() => {
    api.timer.get().then(setT);
    const off1 = api.on('timer:state', (x: Timer | null) => setT(x));
    const off2 = api.on('db:changed', (tables: string[]) => tables.includes('timers') && api.timer.get().then(setT));
    return () => (off1(), off2());
  }, []);
  return t;
}

const fmt = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + ':' + String(sec).padStart(2, '0');
};

export function Study() {
  const { route, navigate } = useNav();
  const tab = route.params.tab ?? 'timer';
  return (
    <div>
      <PageHeader title="Study" subtitle="Timers, study log, exam season and revision tools." />
      <div className="mb-4 overflow-x-auto">
        <Segmented value={tab} onChange={(t) => navigate('study', { tab: t })} options={[{ value: 'timer', label: 'Timer', icon: TimerIcon }, { value: 'log', label: 'Study log', icon: Clock }, { value: 'exams', label: 'Exam season', icon: BookCheck }, { value: 'revision', label: 'Flashcards & quizzes', icon: Layers }]} />
      </div>
      {tab === 'timer' && <TimerPanel />}
      {tab === 'log' && <StudyLog />}
      {tab === 'exams' && <ExamSeason />}
      {tab === 'revision' && <Suspense fallback={null}><Revision /></Suspense>}
    </div>
  );
}

function TimerPanel() {
  const t = useTimer();
  const settings = useSettings();
  const { get } = useSubjects();
  const assignments = useTable('assignments').filter((a) => !a.archived && !['done', 'graded', 'cancelled'].includes(a.status));
  const { toast } = useDialogs();
  const [mode, setMode] = useState<Timer['mode']>('stopwatch');
  const [dur, setDur] = useState({ h: 0, m: 25, s: 0 });
  const [ctx, setCtx] = useState<{ subject_id: string | null; assignment_id: string | null; topic: string }>({ subject_id: null, assignment_id: null, topic: '' });
  const [tick, setTick] = useState(Date.now());
  const [saveNotes, setSaveNotes] = useState<string | null>(null);
  const [alarmOn, setAlarmOn] = useState(isSoundPlaying());
  useEffect(() => onSoundChange(setAlarmOn), []);
  useEffect(() => {
    const iv = setInterval(() => setTick(Date.now()), 250);
    // The alarm itself is played by the app-wide AlarmHost (so it is never doubled and can be stopped anywhere).
    return () => clearInterval(iv);
  }, [settings.study_timer.sound, settings.study_timer.volume, settings.study_timer.repeat_alarm]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== ' ' || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes((e.target as HTMLElement).tagName)) return;
      e.preventDefault();
      if (t?.status === 'running') cmd({ type: 'pause' });
      else if (t?.status === 'paused') cmd({ type: 'resume' });
      else start();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  const cmd = async (c: any) => {
    try {
      return await api.timer.command(c);
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  const start = () => cmd({ type: 'start', mode, target_ms: mode === 'countdown' ? (dur.h * 3600 + dur.m * 60 + dur.s) * 1000 : undefined, ...ctx });
  const active = t && t.status !== 'idle';
  const el = t ? elapsedMs(t, tick) : 0;
  const rem = t ? remainingMs(t, tick) : null;
  const display = !active ? (mode === 'countdown' ? (dur.h * 3600 + dur.m * 60 + dur.s) * 1000 : mode === 'pomodoro' ? settings.timer.focus * 60000 : 0) : rem ?? el;
  const pct = t && t.target_ms ? Math.min(1, el / t.target_ms) : 0;
  const R = 118;
  const C = 2 * Math.PI * R;
  const color = get(t?.subject_id)?.color ?? 'rgb(var(--accent))';
  useEffect(() => {
    document.title = t?.status === 'running' ? `${fmt(rem ?? el)} · Study` : 'MYP Student Hub';
  }, [t?.status, Math.floor(tick / 1000)]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-8 card p-6 sm:p-8 flex flex-col items-center">
        {!active && <Segmented value={mode} onChange={setMode} options={[{ value: 'stopwatch', label: 'Stopwatch', icon: TimerIcon }, { value: 'countdown', label: 'Countdown', icon: Hourglass }, { value: 'pomodoro', label: 'Pomodoro', icon: Repeat }]} />}
        {active && <div className="flex items-center gap-2"><Badge tone="accent">{t!.mode === 'pomodoro' ? `Pomodoro · ${t!.phase === 'focus' ? 'Focus' : t!.phase === 'long_break' ? 'Long break' : 'Short break'} · cycle ${t!.cycle + (t!.phase === 'focus' ? 1 : 0)}` : t!.mode === 'countdown' ? 'Countdown' : 'Stopwatch'}</Badge>{t!.device_id && t!.device_id.startsWith('web') && <Badge tone="muted">started on iPhone</Badge>}</div>}
        <div className="relative my-6" style={{ width: 2 * R + 24, height: 2 * R + 24 }}>
          <svg width={2 * R + 24} height={2 * R + 24} className="-rotate-90">
            <circle cx={R + 12} cy={R + 12} r={R} stroke="rgb(var(--hover))" strokeWidth={10} fill="none" />
            {t?.target_ms ? <circle cx={R + 12} cy={R + 12} r={R} stroke={color} strokeWidth={10} fill="none" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - pct)} style={{ transition: 'stroke-dashoffset 250ms linear' }} /> : null}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <div className="text-[58px] font-semibold tabular tracking-tight leading-none" aria-live="off">{fmt(display)}</div>
            <div className="text-[13px] text-muted mt-2">{t?.status === 'paused' ? 'Paused' : t?.status === 'finished' ? 'Finished' : active ? (rem !== null ? 'remaining' : 'elapsed') : 'Ready'}</div>
          </div>
        </div>
        {!active && mode === 'countdown' && (
          <div className="flex flex-col items-center gap-3 mb-4">
            <div className="flex gap-1.5 flex-wrap justify-center">{settings.study_timer.presets.map((m) => <button key={m} onClick={() => setDur({ h: Math.floor(m / 60), m: m % 60, s: 0 })} className={cx('chip border', dur.h * 60 + dur.m === m && !dur.s ? 'bg-accent-soft text-accent border-accent/30' : 'border-line text-muted hover:bg-hover')}>{m} min</button>)}</div>
            <div className="flex items-center gap-1.5 text-[13px]">
              {(['h', 'm', 's'] as const).map((k) => <label key={k} className="flex items-center gap-1"><Input type="number" min={0} max={k === 'h' ? 23 : 59} className="!w-16 text-center" value={dur[k]} onChange={(e) => setDur({ ...dur, [k]: Math.max(0, Math.min(k === 'h' ? 23 : 59, +e.target.value || 0)) })} aria-label={{ h: 'Hours', m: 'Minutes', s: 'Seconds' }[k]} />{k}</label>)}
            </div>
          </div>
        )}
        {!active && mode === 'pomodoro' && <div className="text-[13px] text-muted mb-4">{settings.timer.focus} min focus · {settings.timer.short_break} min breaks · long break every {settings.timer.long_every} · {settings.study_timer.pomodoro_cycles} cycles</div>}
        <div className="flex gap-2 flex-wrap justify-center">
          {!active && <Button size="lg" variant="primary" icon={Play} onClick={start}>Start</Button>}
          {t?.status === 'running' && <Button size="lg" variant="primary" icon={Pause} onClick={() => cmd({ type: 'pause' })}>Pause</Button>}
          {t?.status === 'paused' && <Button size="lg" variant="primary" icon={Play} onClick={() => cmd({ type: 'resume' })}>Resume</Button>}
          {active && t!.target_ms !== null && <Button size="lg" icon={Plus} onClick={() => cmd({ type: 'extend', add_ms: 5 * 60000 })}>+5 min</Button>}
          {active && <Button size="lg" icon={Square} onClick={() => setSaveNotes('')}>Stop & save</Button>}
          {active && <Button size="lg" variant="ghost" icon={RotateCcw} onClick={() => cmd({ type: 'discard' })}>Discard</Button>}
          {alarmOn && <Button size="sm" variant="danger" icon={VolumeX} onClick={stopSound}>Stop Alarm</Button>}
        </div>
        <div className="grid sm:grid-cols-3 gap-3 w-full max-w-2xl mt-8">
          <label className="block"><span className="label">Subject</span><SubjectSelect value={active ? t!.subject_id : ctx.subject_id} onChange={(v) => (active ? cmd({ type: 'context', subject_id: v, assignment_id: t!.assignment_id, topic: t!.topic }) : setCtx({ ...ctx, subject_id: v }))} /></label>
          <label className="block"><span className="label">Assessment / task</span>
            <Select value={(active ? t!.assignment_id : ctx.assignment_id) ?? ''} onChange={(e) => { const a = assignments.find((x) => x.id === e.target.value); const v = { subject_id: a?.subject_id ?? (active ? t!.subject_id : ctx.subject_id), assignment_id: e.target.value || null, topic: active ? t!.topic : ctx.topic }; active ? cmd({ type: 'context', ...v }) : setCtx(v); }}>
              <option value="">None</option>{assignments.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
            </Select>
          </label>
          <label className="block"><span className="label">Topic</span><Input value={active ? t!.topic : ctx.topic} onChange={(e) => (active ? cmd({ type: 'context', subject_id: t!.subject_id, assignment_id: t!.assignment_id, topic: e.target.value }) : setCtx({ ...ctx, topic: e.target.value }))} placeholder="e.g. Moles" /></label>
        </div>
        <div className="text-[12px] text-subtle mt-4 text-center max-w-lg">Space starts/pauses. Time is measured from saved timestamps, so it stays correct if you minimise the app, restart it, or switch to your iPhone. {settings.study_timer.count_sleep ? 'Time while the Mac sleeps counts.' : 'The timer pauses when the Mac sleeps.'}</div>
      </div>
      <div className="lg:col-span-4 space-y-4">
        <TodaySummary />
        <Card title="Alarm">
          <div className="space-y-3 text-[13px]">
            <Select value={settings.study_timer.sound} onChange={(e) => saveSettings({ study_timer: { sound: e.target.value } })} aria-label="Alarm sound">{BUILTIN_SOUNDS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select>
            <div className="flex items-center gap-2"><Volume2 size={14} className="text-subtle" /><input type="range" min={0} max={1} step={0.05} value={settings.study_timer.volume} onChange={(e) => saveSettings({ study_timer: { volume: +e.target.value } })} className="flex-1 accent-[rgb(var(--accent))]" aria-label="Volume" /><Button size="sm" onClick={() => playSound(settings.study_timer.sound, settings.study_timer.volume)}>Preview</Button></div>
            <label className="flex items-center gap-2"><input type="checkbox" checked={settings.study_timer.repeat_alarm} onChange={(e) => saveSettings({ study_timer: { repeat_alarm: e.target.checked } })} /> Repeat until stopped (max 1 min)</label>
          </div>
        </Card>
      </div>
      <Modal open={saveNotes !== null} onClose={() => setSaveNotes(null)} title="Save study session" width={440} footer={<><Button onClick={() => setSaveNotes(null)}>Cancel</Button><Button variant="primary" onClick={async () => { const r = await cmd({ type: 'stop', notes: saveNotes ?? '' }); setSaveNotes(null); toast(r ? `Saved ${humanDuration((r as any).focus_minutes)}` : 'Too short to save (under 30 seconds)', r ? 'ok' : 'info'); }}>Save</Button></>}>
        <Field label="Notes (optional)"><Textarea rows={3} value={saveNotes ?? ''} onChange={(e) => setSaveNotes(e.target.value)} placeholder="What did you cover?" /></Field>
      </Modal>
    </div>
  );
}

function TodaySummary() {
  const logs = useTable('focus_logs');
  const { today } = useNow();
  const settings = useSettings();
  const { get } = useSubjects();
  const ws = startOfWeek(today, settings.appearance.week_starts_monday);
  const sum = (from: string) => logs.filter((l) => l.kind === 'focus' && l.started_at.slice(0, 10) >= from).reduce((t, l) => t + l.focus_minutes, 0);
  const bySubject = new Map<string | null, number>();
  for (const l of logs) if (l.kind === 'focus' && l.started_at.slice(0, 10) >= ws) bySubject.set(l.subject_id, (bySubject.get(l.subject_id) ?? 0) + l.focus_minutes);
  return (
    <Card title="Summary">
      <div className="grid grid-cols-3 gap-2 mb-3">
        {[['Today', sum(today)], ['This week', sum(ws)], ['This month', sum(today.slice(0, 8) + '01')]].map(([l, v]) => <div key={l as string}><div className="text-[11.5px] text-muted">{l}</div><div className="text-[17px] font-semibold tabular">{humanDuration(v as number)}</div></div>)}
      </div>
      {[...bySubject.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, m]) => <div key={id ?? 'none'} className="flex items-center gap-2 text-[12.5px] py-0.5"><SubjectDot color={get(id)?.color} /><span className="flex-1 truncate">{get(id)?.name ?? 'No subject'}</span><span className="text-muted tabular">{humanDuration(m)}</span></div>)}
    </Card>
  );
}

function StudyLog() {
  const logs = useTable('focus_logs').filter((l) => l.kind === 'focus').sort((a, b) => b.started_at.localeCompare(a.started_at));
  const { get, active } = useSubjects();
  const { confirm } = useDialogs();
  const [edit, setEdit] = useState<any | null>(null);
  const [subject, setSubject] = useState('');
  const shown = logs.filter((l) => !subject || l.subject_id === subject);
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Select className="!w-48 !h-8" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Subject"><option value="">All subjects</option>{active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
        <Button size="sm" icon={Plus} onClick={() => setEdit({ started_at: new Date().toISOString().slice(0, 16), minutes: 30, subject_id: null, topic: '', notes: '' })}>Add manually</Button>
      </div>
      {shown.length ? (
        <div className="card divide-y divide-line">
          {shown.slice(0, 300).map((l) => (
            <div key={l.id} className="flex items-center gap-3 px-4 py-2.5 group">
              <SubjectDot color={get(l.subject_id)?.color} />
              <div className="flex-1 min-w-0"><div className="text-[13.5px]">{get(l.subject_id)?.name ?? 'General study'}{l.topic ? ` · ${l.topic}` : ''}</div><div className="text-[12px] text-muted">{format(new Date(l.started_at), 'EEE d MMM, HH:mm')} · {l.session_type}{l.notes ? ` · ${l.notes.slice(0, 60)}` : ''}</div></div>
              <span className="tabular text-[13px] font-medium">{humanDuration(l.focus_minutes)}</span>
              <div className="opacity-0 group-hover:opacity-100 flex"><IconButton icon={Pencil} label="Edit" onClick={() => setEdit({ id: l.id, started_at: l.started_at.slice(0, 16), minutes: l.focus_minutes, subject_id: l.subject_id, topic: l.topic, notes: l.notes })} /><IconButton icon={Trash2} label="Delete" onClick={async () => (await confirm({ title: 'Delete this study session?', danger: true, confirmLabel: 'Delete' })) && db.remove('focus_logs', l.id)} /></div>
            </div>
          ))}
        </div>
      ) : (
        <Empty icon={Clock} title="No study sessions yet">Use the timer or add a session manually.</Empty>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit study session' : 'Add study session'} width={460} footer={<><Button onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" onClick={async () => { const started = new Date(edit.started_at).toISOString(); const row = { subject_id: edit.subject_id, topic: edit.topic, notes: edit.notes, started_at: started, ended_at: new Date(Date.parse(started) + edit.minutes * 60000).toISOString(), focus_minutes: edit.minutes, kind: 'focus' as const, session_type: 'manual' as const, completed: true }; edit.id ? await db.update('focus_logs', edit.id, row) : await db.create('focus_logs', row); setEdit(null); }}>Save</Button></>}>
        {edit && <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3"><Field label="Started"><Input type="datetime-local" value={edit.started_at} onChange={(e) => setEdit({ ...edit, started_at: e.target.value })} /></Field><Field label="Minutes"><Input type="number" min={1} value={edit.minutes} onChange={(e) => setEdit({ ...edit, minutes: Math.max(1, +e.target.value || 1) })} /></Field></div>
          <Field label="Subject"><SubjectSelect value={edit.subject_id} onChange={(v) => setEdit({ ...edit, subject_id: v })} /></Field>
          <Field label="Topic"><Input value={edit.topic} onChange={(e) => setEdit({ ...edit, topic: e.target.value })} /></Field>
          <Field label="Notes"><Textarea rows={2} value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}

function ExamSeason() {
  const exams = useTable('exams');
  const periods = useTable('academic_periods');
  const sessions = useTable('study_sessions');
  const logs = useTable('focus_logs');
  const { today } = useNow();
  const { get } = useSubjects();
  const { navigate } = useNav();
  const season = periods.find((p) => p.kind === 'exam_season' && p.end_date >= today);
  const upcoming = exams.filter((e) => e.date >= today).sort((a, b) => (a.date + (a.time ?? '')).localeCompare(b.date + (b.time ?? '')));
  const next = upcoming[0];
  const studied = (examId: string) => logs.filter((l) => l.exam_id === examId).reduce((t, l) => t + l.focus_minutes, 0) + sessions.filter((s) => s.exam_id === examId && s.status === 'completed').reduce((t, s) => t + (s.actual_minutes || wallMinutes(s.end) - wallMinutes(s.start)), 0);
  const planned = (examId: string) => sessions.filter((s) => s.exam_id === examId && s.status === 'planned').reduce((t, s) => t + wallMinutes(s.end) - wallMinutes(s.start), 0);
  return (
    <div className="space-y-4">
      {season && <div className="card px-4 py-3 flex items-center gap-3"><Badge tone="danger">{season.name}</Badge><span className="text-[13px] text-muted">{season.start_date} → {season.end_date}{season.start_date > today ? ` · starts ${relativeDay(season.start_date, today)}` : ' · in progress'}</span></div>}
      {next ? (
        <div className="card p-5">
          <div className="text-[12px] text-muted">Next exam</div>
          <div className="flex items-baseline gap-3 flex-wrap"><h2 className="text-[22px] font-semibold">{next.title}</h2><span className="text-[15px] text-accent font-semibold">{relativeDay(next.date, today)}</span></div>
          <div className="text-[13px] text-muted">{format(parseISO(next.date), 'EEEE d MMMM')}{next.time ? ` · ${next.time}` : ''} · {humanDuration(next.duration_minutes)}{next.location ? ` · ${next.location}` : ''}</div>
          {next.notes && <div className="text-[13px] mt-2 whitespace-pre-wrap">{next.notes}</div>}
        </div>
      ) : (
        <Empty icon={BookCheck} title="No upcoming exams" action={<Button onClick={() => navigate('study', { tab: 'revision' })}>Register exams</Button>}>Add your exam timetable under Flashcards & quizzes → Exams.</Empty>
      )}
      {upcoming.length > 0 && (
        <div className="card divide-y divide-line">
          {upcoming.map((e) => {
            const topics = e.topics.length ? (e.topics.filter((t) => t.done).length / e.topics.length) * 100 : 0;
            const done = studied(e.id);
            return (
              <button key={e.id} onClick={() => navigate('study', { tab: 'revision', exam: e.id })} className="w-full text-left px-4 py-3 hover:bg-hover grid grid-cols-12 gap-3 items-center">
                <div className="col-span-12 sm:col-span-4"><div className="text-[13.5px] font-medium flex items-center gap-2"><SubjectDot color={get(e.subject_id)?.color} />{e.title}</div><div className="text-[12px] text-muted">{e.date}{e.time ? ' ' + e.time : ''} · {relativeDay(e.date, today)}</div></div>
                <div className="col-span-6 sm:col-span-3"><div className="text-[11.5px] text-muted">Topics {e.topics.filter((t) => t.done).length}/{e.topics.length}</div><Progress value={topics} color={get(e.subject_id)?.color} /></div>
                <div className="col-span-6 sm:col-span-3"><div className="text-[11.5px] text-muted">Studied {humanDuration(done)} / {humanDuration(e.revision_minutes_goal)}</div><Progress value={(done / Math.max(1, e.revision_minutes_goal)) * 100} color="rgb(var(--ok))" /></div>
                <div className="col-span-12 sm:col-span-2 text-[12px] text-muted sm:text-right">{humanDuration(planned(e.id))} planned</div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
export { addDays, currentPeriods };
