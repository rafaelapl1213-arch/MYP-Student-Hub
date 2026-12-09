import { useEffect, useState } from 'react';
import { User, BookOpen, Clock, Bell, Monitor, Palette, Database, Sparkles, Globe, Plus, Download, Upload, FolderOpen, ShieldCheck, Timer, Trash2, RefreshCw, Check, AlertTriangle, Calculator, Volume2 } from 'lucide-react';
import { BUILTIN_SOUNDS, MAC_SOUNDS, playSound } from '../lib/sound';
import { Button, Card, Field, Input, PageHeader, Select, Switch, Textarea, cx, useDialogs, SubjectDot, Badge, Modal, Segmented, Progress } from '../components/ui';
import { OffsetPicker } from '../components/editors';
import { GamificationSettings } from '../components/Achievements';
import { SOUND_CATEGORIES } from '../../shared/reminders';
import { SubjectSettings } from './Subject';
import { useNav } from '../lib/nav';
import { saveSettings, useSettings, useSubjects } from '../lib/store';
import { PROVIDER_PRESETS } from '../../shared/ai';
import { api, db } from '../lib/api';
import { useAiStatus } from '../lib/ai';
import { fileSize, fmtTs } from '../lib/format';
import { systemTimeZone, uid } from '../../shared/dates';
import type { Subject } from '../../shared/schema';

const TABS = [
  { id: 'profile', label: 'Profile', icon: User, k: 'name school goals grade level programme' },
  { id: 'subjects', label: 'Subjects', icon: BookOpen, k: 'subjects colours teachers criteria hl sl' },
  { id: 'grading', label: 'Grade conversion & GPA', icon: Calculator, k: 'grades conversion mined usa gpa table boundaries formative prediction' },
  { id: 'study', label: 'Study planner', icon: Clock, k: 'study hours days planner sessions' },
  { id: 'focus', label: 'Study timers', icon: Timer, k: 'pomodoro stopwatch countdown presets alarm sleep' },
  { id: 'notifications', label: 'Notifications', icon: Bell, k: 'reminders quiet hours snooze' },
  { id: 'sounds', label: 'Sounds & delivery', icon: Volume2, k: 'sound alert notification iphone devices lesson reminders' },
  { id: 'background', label: 'Background', icon: Monitor, k: 'menu bar login launch keep running' },
  { id: 'appearance', label: 'Appearance', icon: Palette, k: 'theme dark light text size contrast motion week companions achievements atlas nova dragon phoenix' },
  { id: 'time', label: 'Date, time & language', icon: Globe, k: 'time zone date format language' },
  { id: 'data', label: 'Data & backups', icon: Database, k: 'backup export restore erase' },
  { id: 'ai', label: 'AI providers', icon: Sparkles, k: 'ollama ai cloud gemini openai model' },
  { id: 'about', label: 'Privacy, updates & about', icon: ShieldCheck, k: 'privacy version update github' },
] as const;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function SettingsPage() {
  const { route } = useNav();
  const [tab, setTab] = useState<string>(route.params.tab ?? 'profile');
  const [q, setQ] = useState('');
  const shown = TABS.filter((t) => !q || (t.label + ' ' + t.k).toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <PageHeader title="Settings" subtitle="Changes are saved instantly." />
      <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-6">
        <nav className="space-y-0.5" aria-label="Settings sections">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search settings" className="input !h-8 mb-2 text-[12.5px]" aria-label="Search settings" />
          {shown.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} className={cx('w-full flex items-center gap-2.5 h-8 px-2.5 rounded-lg text-[13px]', tab === t.id ? 'bg-panel shadow-card text-ink font-medium dark:bg-hover' : 'text-muted hover:bg-hover hover:text-ink')}>
              <t.icon size={15} className={tab === t.id ? 'text-accent' : ''} /> {t.label}
            </button>
          ))}
        </nav>
        <div className="max-w-3xl space-y-4 min-w-0">
          {tab === 'profile' && <Profile />}
          {tab === 'subjects' && <Subjects />}
          {tab === 'study' && <Study />}
          {tab === 'focus' && <FocusSettings />}
          {tab === 'grading' && <GradingLink />}
          {tab === 'sounds' && <SoundSettings />}
          {tab === 'notifications' && <NotificationsSettings />}
          {tab === 'background' && <Background />}
          {tab === 'appearance' && <><Appearance /><GamificationSettings /></>}
          {tab === 'time' && <><TimeZone /><Locale /></>}
          {tab === 'data' && <Data />}
          {tab === 'ai' && <><LocalAi /><CloudAi /></>}
          {tab === 'about' && <><About /><Updates /></>}
        </div>
      </div>
    </div>
  );
}

function useSave() {
  const { toast } = useDialogs();
  return async (patch: unknown) => {
    try {
      await saveSettings(patch);
    } catch (e: any) {
      toast('Not saved: ' + e.message, 'danger');
    }
  };
}

function Profile() {
  const s = useSettings();
  const save = useSave();
  const [p, setP] = useState(s.profile);
  useEffect(() => {
    setP(s.profile);
  }, [s.profile]);
  const blur = () => save({ profile: p });
  return (
    <Card title="Student profile">
      <div className="space-y-4" onBlur={blur}>
        <Field label="Preferred name"><Input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Academic year"><Input value={p.academic_year} onChange={(e) => setP({ ...p, academic_year: e.target.value })} /></Field>
          <Field label="Grade level"><Input value={p.grade_level} onChange={(e) => setP({ ...p, grade_level: e.target.value })} /></Field>
          <Field label="Programme year"><Select value={p.programme_year} onChange={(e) => (setP({ ...p, programme_year: e.target.value }), save({ profile: { programme_year: e.target.value } }))}>{[1, 2, 3, 4, 5].map((y) => <option key={y}>MYP Year {y}</option>)}</Select></Field>
        </div>
        <Field label="School"><Input value={p.school} onChange={(e) => setP({ ...p, school: e.target.value })} /></Field>
        <Field label="Academic goals"><Textarea rows={3} value={p.goals} onChange={(e) => setP({ ...p, goals: e.target.value })} /></Field>
      </div>
    </Card>
  );
}

function Subjects() {
  const { all } = useSubjects();
  const [edit, setEdit] = useState<Subject | null | 'new'>(null);
  const sorted = [...all].sort((a, b) => Number(a.archived) - Number(b.archived) || a.sort_order - b.sort_order);
  const move = async (s: Subject, dir: -1 | 1) => {
    const act = sorted.filter((x) => !x.archived);
    const i = act.findIndex((x) => x.id === s.id);
    const j = i + dir;
    if (j < 0 || j >= act.length) return;
    const order = [...act];
    [order[i], order[j]] = [order[j], order[i]];
    for (let k = 0; k < order.length; k++) if (order[k].sort_order !== k) await db.update('subjects', order[k].id, { sort_order: k });
  };
  return (
    <Card title="Subjects" action={<Button size="sm" icon={Plus} onClick={() => setEdit('new')}>Add subject</Button>}>
      <div className="divide-y divide-line">
        {sorted.map((s) => (
          <div key={s.id} className={cx('flex items-center gap-3 py-2.5', s.archived && 'opacity-50')}>
            <SubjectDot color={s.color} size={10} />
            <div className="flex-1 min-w-0">
              <div className="text-[13.5px] font-medium">{s.name} {s.archived && <Badge tone="muted">Archived</Badge>}</div>
              <div className="text-[12px] text-muted truncate">{s.active_criteria.map((c) => `${c}: ${s.criteria_names[c]}`).join(' · ')}</div>
            </div>
            {s.target_grade && <Badge>Target {s.target_grade}</Badge>}
            {!s.archived && <><Button size="sm" variant="ghost" onClick={() => move(s, -1)} aria-label="Move up">↑</Button><Button size="sm" variant="ghost" onClick={() => move(s, 1)} aria-label="Move down">↓</Button></>}
            <Button size="sm" onClick={() => setEdit(s)}>Edit</Button>
          </div>
        ))}
      </div>
      <SubjectSettings s={edit === 'new' ? null : edit} open={!!edit} onClose={() => setEdit(null)} />
    </Card>
  );
}

function Study() {
  const s = useSettings();
  const save = useSave();
  const st = s.study;
  const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, Number.isFinite(n) ? n : a));
  return (
    <>
      <Card title="Study days and hours">
        <p className="text-[12.5px] text-muted mb-3">The planner only places study inside these windows. Days without their own hours use the default window.</p>
        <div className="grid grid-cols-2 gap-3 mb-4">
          <Field label="Default window starts"><Input type="time" value={st.default_window.start} onChange={(e) => save({ study: { default_window: { start: e.target.value } } })} /></Field>
          <Field label="Default window ends"><Input type="time" value={st.default_window.end} onChange={(e) => save({ study: { default_window: { end: e.target.value } } })} /></Field>
        </div>
        <div className="divide-y divide-line border border-line rounded-xl">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const on = st.days.includes(d);
            const custom = st.windows[String(d)];
            return (
              <div key={d} className="flex items-center gap-3 px-3 py-2">
                <Switch checked={on} onChange={(v) => save({ study: { days: v ? [...st.days, d] : st.days.filter((x) => x !== d) } })} label={undefined} />
                <span className="w-24 text-[13px] font-medium">{DAYS[d]}</span>
                {on && (custom?.length ? (
                  <div className="flex items-center gap-2 flex-wrap flex-1">
                    {custom.map((w, i) => (
                      <span key={i} className="flex items-center gap-1">
                        <Input type="time" className="!h-7 !w-[104px]" value={w.start} onChange={(e) => save({ study: { windows: { ...st.windows, [d]: custom.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) } } })} />
                        –
                        <Input type="time" className="!h-7 !w-[104px]" value={w.end} onChange={(e) => save({ study: { windows: { ...st.windows, [d]: custom.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) } } })} />
                        <button className="text-subtle hover:text-danger text-[12px]" aria-label="Remove window" onClick={() => save({ study: { windows: { ...st.windows, [d]: custom.filter((_, j) => j !== i) } } })}>×</button>
                      </span>
                    ))}
                    <Button size="sm" variant="ghost" onClick={() => save({ study: { windows: { ...st.windows, [d]: [...custom, { start: '19:30', end: '20:30' }] } } })}>+ window</Button>
                  </div>
                ) : (
                  <span className="flex-1 text-[12.5px] text-muted">{st.default_window.start}–{st.default_window.end} <button className="ml-2 underline" onClick={() => save({ study: { windows: { ...st.windows, [d]: [{ ...st.default_window }] } } })}>Set custom hours</button></span>
                ))}
              </div>
            );
          })}
        </div>
      </Card>
      <Card title="Session preferences">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Study block length (min)"><Input type="number" min={15} max={180} value={st.session_minutes} onChange={(e) => save({ study: { session_minutes: clamp(+e.target.value, 15, 180) } })} /></Field>
          <Field label="Break between blocks (min)"><Input type="number" min={0} max={60} value={st.break_minutes} onChange={(e) => save({ study: { break_minutes: clamp(+e.target.value, 0, 60) } })} /></Field>
          <Field label="Maximum study per day (min)"><Input type="number" min={15} max={900} step={15} value={st.max_daily_minutes} onChange={(e) => save({ study: { max_daily_minutes: clamp(+e.target.value, 15, 900) } })} /></Field>
          <Field label="Start exam revision (days before)"><Input type="number" min={1} max={60} value={st.exam_revision_days} onChange={(e) => save({ study: { exam_revision_days: clamp(+e.target.value, 1, 60) } })} /></Field>
        </div>
      </Card>
    </>
  );
}

function FocusSettings() {
  const t = useSettings().timer;
  const st = useSettings().study_timer;
  const save = useSave();
  return (
    <Card title="Study timers (Pomodoro, stopwatch, countdown)">
      <div className="grid grid-cols-4 gap-3">
        <Field label="Focus (min)"><Input type="number" min={1} max={180} value={t.focus} onChange={(e) => save({ timer: { focus: +e.target.value } })} /></Field>
        <Field label="Short break"><Input type="number" min={1} max={60} value={t.short_break} onChange={(e) => save({ timer: { short_break: +e.target.value } })} /></Field>
        <Field label="Long break"><Input type="number" min={1} max={90} value={t.long_break} onChange={(e) => save({ timer: { long_break: +e.target.value } })} /></Field>
        <Field label="Long break every"><Input type="number" min={2} max={10} value={t.long_every} onChange={(e) => save({ timer: { long_every: +e.target.value } })} /></Field>
      </div>
      <div className="divide-y divide-line mt-2">
        <Switch label="Notify when a phase ends" checked={t.notify} onChange={(v) => save({ timer: { notify: v } })} />
        <Switch label="Start breaks automatically" checked={t.auto_start_breaks} onChange={(v) => save({ timer: { auto_start_breaks: v } })} />
        <Switch label="Continue to the next focus block automatically" checked={st.auto_continue} onChange={(v) => save({ study_timer: { auto_continue: v } })} />
        <Switch label="Count time while the Mac is asleep" description="Off: a running timer pauses when the Mac goes to sleep." checked={st.count_sleep} onChange={(v) => save({ study_timer: { count_sleep: v } })} />
      </div>
      <div className="grid grid-cols-2 gap-3 mt-3">
        <Field label="Pomodoro cycles"><Input type="number" min={1} max={12} value={st.pomodoro_cycles} onChange={(e) => save({ study_timer: { pomodoro_cycles: Math.max(1, Math.min(12, +e.target.value || 1)) } })} /></Field>
        <Field label="Countdown presets (minutes, comma-separated)"><Input defaultValue={st.presets.join(', ')} onBlur={(e) => { const v = e.target.value.split(/[ ,]+/).map(Number).filter((n) => n > 0 && n <= 600).slice(0, 12); if (v.length) save({ study_timer: { presets: v } }); }} /></Field>
      </div>
      <p className="text-[12px] text-subtle mt-2">New durations apply when the timer is reset or moves to the next phase.</p>
    </Card>
  );
}

function NotificationsSettings() {
  const n = useSettings().notifications;
  const save = useSave();
  const { toast } = useDialogs();
  return (
    <>
      <Card title="Reminders">
        <div className="divide-y divide-line">
          <Switch label="Enable desktop notifications" checked={n.enabled} onChange={(v) => save({ notifications: { enabled: v } })} description="When off, reminders are still recorded in the in-app notification centre without a desktop alert." />
          <Switch label="Play sound" checked={n.sound} onChange={(v) => save({ notifications: { sound: v } })} />
        </div>
        <div className="flex items-center gap-3 mt-3">
          <Button icon={Bell} onClick={() => api.notify.test().then((ok: boolean) => toast(ok ? (api.platform === 'web' ? 'Test notification sent' : 'Test notification sent — check the top-right of your screen') : 'Notifications are not supported here', ok ? 'ok' : 'danger')).catch((e: any) => toast(String(e?.message ?? e), 'danger'))}>
            {api.platform === 'web' ? 'Allow notifications on this device' : 'Send test notification'}
          </Button>
          <span className="text-[12px] text-muted">
            {api.platform === 'web'
              ? 'iPhone: works only when opened from the Home Screen (iOS 16.4+). Reminders while the app is closed need the push set-up in docs/CLOUD-SETUP.md.'
              : 'If nothing appears: System Settings → Notifications → MYP Student Hub → Allow notifications.'}
          </span>
        </div>
      </Card>
      <Card title="Default reminder times">
        <div className="space-y-4">
          {([['homework', 'Assignments & homework'], ['assessment', 'Assessments, tests & labs'], ['project', 'Projects, essays & presentations'], ['exam', 'Exams'], ['meeting', 'Meetings'], ['event', 'Events'], ['task', 'Tasks'], ['study_session', 'Study sessions']] as const).map(([k, l]) => (
            <Field key={k} label={l}><OffsetPicker value={n[k] ?? null} defaults={n[k] ?? []} onChange={(v) => v && save({ notifications: { [k]: v } })} /></Field>
          ))}
        </div>
      </Card>
      <Card title="Daily and weekly">
        <div className="divide-y divide-line">
          <div className="flex items-center justify-between gap-4"><Switch label="Morning priorities" checked={n.daily_enabled} onChange={(v) => save({ notifications: { daily_enabled: v } })} /><Input type="time" className="!w-28" value={n.daily_time} onChange={(e) => save({ notifications: { daily_time: e.target.value } })} aria-label="Daily summary time" /></div>
          <div className="flex items-center justify-between gap-4"><Switch label="Overdue work reminder" checked={n.overdue_enabled} onChange={(v) => save({ notifications: { overdue_enabled: v } })} /><Input type="time" className="!w-28" value={n.overdue_time} onChange={(e) => save({ notifications: { overdue_time: e.target.value } })} aria-label="Overdue reminder time" /></div>
          <div className="flex items-center justify-between gap-4"><Switch label="Weekly planning" checked={n.weekly_enabled} onChange={(v) => save({ notifications: { weekly_enabled: v } })} /><div className="flex gap-2"><Select className="!w-32" value={n.weekly_day} onChange={(e) => save({ notifications: { weekly_day: +e.target.value } })} aria-label="Weekly day">{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</Select><Input type="time" className="!w-28" value={n.weekly_time} onChange={(e) => save({ notifications: { weekly_time: e.target.value } })} aria-label="Weekly time" /></div></div>
        </div>
      </Card>
      <Card title="Quiet hours">
        <Switch label="Hold reminders during quiet hours" checked={n.quiet_enabled} onChange={(v) => save({ notifications: { quiet_enabled: v } })} description="Reminders that fall in this window are delivered when it ends." />
        <div className="grid grid-cols-2 gap-3 mt-2">
          <Field label="From"><Input type="time" value={n.quiet_start} onChange={(e) => save({ notifications: { quiet_start: e.target.value } })} /></Field>
          <Field label="Until"><Input type="time" value={n.quiet_end} onChange={(e) => save({ notifications: { quiet_end: e.target.value } })} /></Field>
        </div>
      </Card>
    </>
  );
}

function Background() {
  const b = useSettings().background;
  const save = useSave();
  const [info, setInfo] = useState<any>(null);
  useEffect(() => {
    api.app.info().then(setInfo);
  }, []);
  return (
    <Card title="Background reminders">
      <div className="rounded-xl bg-elev border border-line p-3 text-[12.5px] text-muted leading-relaxed mb-3">
        Reminders are sent by MYP Student Hub itself — there is no hidden background service. Notifications work while the app is running: with its window open, or with the window closed and the app kept in the menu bar. If you quit the app completely, nothing can notify you; the next time it opens you get a summary of anything you missed.
      </div>
      <div className="divide-y divide-line">
        <Switch label="Keep running when the window is closed" checked={b.keep_running} onChange={(v) => save({ background: { keep_running: v } })} description="Closing the window hides it; reminders continue. Quit with ⌘Q or from the menu-bar icon." />
        <Switch label="Show menu-bar icon" checked={b.show_menu_bar} onChange={(v) => save({ background: { show_menu_bar: v } })} description="Quick view of upcoming deadlines, the focus timer, and pausing reminders." />
        <Switch label="Open at login (hidden, in the menu bar)" checked={b.launch_at_login} onChange={(v) => save({ background: { launch_at_login: v } })} description={<>Adds MYP Student Hub to System Settings → General → Login Items. You can remove it there at any time.{info && !info.loginItem && b.launch_at_login && ' (Applies to the installed app; not active when running from source.)'}</>} />
      </div>
    </Card>
  );
}

function Appearance() {
  const a = useSettings().appearance;
  const save = useSave();
  return (
    <Card title="Appearance & accessibility">
      <div className="space-y-4">
        <Field label="Theme"><Segmented value={a.theme} onChange={(v) => save({ appearance: { theme: v } })} options={[{ value: 'system', label: 'Match macOS' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></Field>
        <Field label={`Text size · ${Math.round(a.font_scale * 100)}%`}><input type="range" min={0.85} max={1.4} step={0.05} value={a.font_scale} onChange={(e) => save({ appearance: { font_scale: +e.target.value } })} className="w-72 accent-[rgb(var(--accent))]" aria-label="Text size" /></Field>
        <div className="divide-y divide-line">
          <Switch label="Reduce motion" checked={a.reduced_motion} onChange={(v) => save({ appearance: { reduced_motion: v } })} description="Turns off transitions. Also follows the macOS Reduce Motion setting." />
          <Switch label="Increase contrast" checked={a.high_contrast} onChange={(v) => save({ appearance: { high_contrast: v } })} />
          <Switch label="Week starts on Monday" checked={a.week_starts_monday} onChange={(v) => save({ appearance: { week_starts_monday: v } })} />
          <Switch label="Subject colours in the timetable" description="Off: periods stay neutral and colour only marks assessments, meetings, events, study sessions and reminders on their dates." checked={a.timetable_subject_colors} onChange={(v) => save({ appearance: { timetable_subject_colors: v } })} />
        </div>
      </div>
    </Card>
  );
}

function TimeZone() {
  const s = useSettings();
  const save = useSave();
  const zones: string[] = (Intl as any).supportedValuesOf ? (Intl as any).supportedValuesOf('timeZone') : [];
  const cur = s.timezone || systemTimeZone();
  return (
    <Card title="Time zone">
      <Field label="Deadlines, events and reminders use" hint={`This Mac is set to ${systemTimeZone()}. Change this only if you study in a different time zone from your school.`}>
        <Select value={cur} onChange={(e) => save({ timezone: e.target.value === systemTimeZone() ? '' : e.target.value })}>{zones.map((z) => <option key={z}>{z}</option>)}</Select>
      </Field>
      <div className="text-[12.5px] text-muted mt-3">Current time there: {new Date().toLocaleString(undefined, { timeZone: cur, dateStyle: 'full', timeStyle: 'short' })}</div>
    </Card>
  );
}

function Data() {
  const s = useSettings();
  const save = useSave();
  const { toast, confirm } = useDialogs();
  const [backups, setBackups] = useState<any[]>([]);
  const [info, setInfo] = useState<any>(null);
  const [inspect, setInspect] = useState<{ file: string; validation: any } | null>(null);
  const [mode, setMode] = useState<'replace' | 'merge'>('merge');
  const refresh = () => api.backup.list().then(setBackups);
  useEffect(() => {
    refresh();
    api.app.info().then(setInfo);
  }, []);
  const run = async (fn: () => Promise<any>, ok: string) => {
    try {
      const r = await fn();
      if (r) toast(ok);
      refresh();
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  const restore = async () => {
    if (!inspect) return;
    if (mode === 'replace' && !(await confirm({ title: 'Replace all data?', message: 'Everything currently in MYP Student Hub will be replaced by this backup. A safety backup of your current data is saved first, so this can be undone.', danger: true, confirmLabel: 'Replace my data', typeToConfirm: 'REPLACE' }))) return;
    try {
      const r = await api.backup.restore(mode);
      setInspect(null);
      toast(mode === 'merge' ? `Merged: ${r.result.added} added, ${r.result.updated} updated, ${r.result.keptLocal} kept` : 'Backup restored');
      refresh();
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  return (
    <>
      <Card title="Backups">
        <div className="flex gap-2 flex-wrap">
          <Button variant="primary" icon={Download} onClick={() => run(() => api.backup.create(), 'Backup saved and verified')}>Back up now</Button>
          <Button icon={Download} onClick={() => run(() => api.backup.saveAs(), 'Backup saved')}>Save backup as…</Button>
          <Button icon={Upload} onClick={async () => { try { const r = await api.backup.inspect(null); if (r) setInspect(r); } catch (e: any) { toast(e.message, 'danger'); } }}>Restore from file…</Button>
          <Button variant="ghost" icon={FolderOpen} onClick={() => api.app.openFolder('backups')}>Show in Finder</Button>
        </div>
        <div className="grid grid-cols-2 gap-3 mt-4">
          <Field label="Automatic backups"><Select value={s.backup.auto} onChange={(e) => save({ backup: { auto: e.target.value } })}><option value="off">Off</option><option value="daily">Daily</option><option value="weekly">Weekly</option></Select></Field>
          <Field label="Keep automatic backups" hint="Only the oldest automatic backups beyond this number are removed. Manual backups are never deleted."><Input type="number" min={1} max={100} value={s.backup.keep} onChange={(e) => save({ backup: { keep: Math.max(1, Math.min(100, +e.target.value)) } })} /></Field>
        </div>
        {s.backup.last_auto && <div className="text-[12px] text-subtle mt-2">Last automatic backup: {fmtTs(s.backup.last_auto)}</div>}
        <div className="mt-4 border border-line rounded-xl divide-y divide-line max-h-72 overflow-y-auto">
          {backups.map((b) => (
            <div key={b.file} className="flex items-center gap-3 px-3 py-2 text-[12.5px]">
              <Badge tone={b.kind === 'manual' ? 'accent' : b.kind === 'safety' ? 'warn' : 'muted'}>{b.kind}</Badge>
              <span className="flex-1 truncate">{b.name}</span>
              <span className="text-subtle">{fileSize(b.size)}</span>
              <Button size="sm" variant="ghost" onClick={async () => { try { setInspect(await api.backup.inspect(b.file)); } catch (e: any) { toast(e.message, 'danger'); } }}>Restore…</Button>
            </div>
          ))}
          {!backups.length && <div className="px-3 py-4 text-[12.5px] text-subtle">No backups yet.</div>}
        </div>
      </Card>
      <Card title="Export">
        <p className="text-[12.5px] text-muted mb-3">JSON backups contain everything and can be restored. CSV files open in Numbers or Excel. Calendar export (.ics) is in the Calendar page.</p>
        <div className="flex gap-2">
          <Button icon={Download} onClick={() => run(() => api.backup.saveAs(), 'Exported JSON')}>Export JSON</Button>
          <Button icon={Download} onClick={() => run(() => api.backup.exportCsv(), 'CSV files exported')}>Export CSV</Button>
        </div>
      </Card>
      <Card title="Storage">
        {info && (
          <div className="text-[12.5px] space-y-1.5">
            <div><span className="text-muted">Data folder:</span> <code className="text-[12px]">{info.dataDir}</code></div>
            <div><span className="text-muted">Database:</span> <code className="text-[12px]">{info.dbFile}</code></div>
            {info.recovered && <div className="text-warn flex items-center gap-1.5"><AlertTriangle size={13} /> The database was recovered from {info.recovered.from}. The damaged file was kept as {info.recovered.corruptFile}.</div>}
          </div>
        )}
        <div className="flex gap-2 mt-3">
          <Button size="sm" variant="ghost" icon={FolderOpen} onClick={() => api.app.openFolder('data')}>Open data folder</Button>
          <Button size="sm" variant="ghost" className="!text-danger" icon={Trash2} onClick={async () => {
            if (await confirm({ title: 'Erase all data?', message: 'Every subject, assignment, grade, note and setting will be erased and onboarding will start again. A safety backup is saved first.', danger: true, confirmLabel: 'Erase everything', typeToConfirm: 'DELETE ALL MY DATA' })) {
              try { const r = await api.app.wipe('DELETE ALL MY DATA'); toast('All data erased. Safety backup: ' + r.safety.split('/').pop()); location.reload(); } catch (e: any) { toast(e.message, 'danger'); }
            }
          }}>Erase all data…</Button>
        </div>
      </Card>
      <Modal open={!!inspect} onClose={() => setInspect(null)} title="Restore backup" width={540}
        footer={<><Button onClick={() => setInspect(null)}>Cancel</Button><Button variant={mode === 'replace' ? 'danger' : 'primary'} disabled={!inspect?.validation.ok} onClick={restore}>{mode === 'replace' ? 'Replace my data' : 'Merge into my data'}</Button></>}>
        {inspect && (
          <div className="space-y-3 text-[13px]">
            <div className="text-muted break-all">{inspect.file}</div>
            {inspect.validation.ok ? (
              <div className="flex items-center gap-2 text-ok"><Check size={15} /> Backup verified{inspect.validation.exported_at ? ` · created ${fmtTs(inspect.validation.exported_at)}` : ''}</div>
            ) : (
              <div className="text-danger"><div className="font-medium flex items-center gap-1.5"><AlertTriangle size={15} /> This backup cannot be restored</div><ul className="list-disc pl-5 mt-1 text-[12.5px]">{inspect.validation.errors.slice(0, 6).map((e: string) => <li key={e}>{e}</li>)}</ul></div>
            )}
            {inspect.validation.warnings?.map((w: string) => <div key={w} className="text-warn text-[12.5px]">{w}</div>)}
            <div className="grid grid-cols-3 gap-1.5 text-[12px]">{Object.entries(inspect.validation.counts).filter(([, n]) => (n as number) > 0).map(([t, n]) => <div key={t} className="bg-hover rounded-md px-2 py-1"><span className="text-muted">{t.replace('_', ' ')}</span> <b>{n as number}</b></div>)}</div>
            {inspect.validation.ok && (
              <Field label="How should conflicts be handled?">
                <Segmented value={mode} onChange={setMode} options={[{ value: 'merge', label: 'Merge (keep newest version of each item)' }, { value: 'replace', label: 'Replace everything' }]} />
              </Field>
            )}
            <div className="text-[12px] text-subtle">A safety backup of your current data is created automatically before restoring.</div>
          </div>
        )}
      </Modal>
    </>
  );
}

function LocalAi() {
  const s = useSettings();
  const save = useSave();
  const { toast, confirm } = useDialogs();
  const { status, refresh, ready } = useAiStatus(true);
  const [pull, setPull] = useState<{ model: string; status: string; pct: number } | null>(null);
  const download = async (name: string, sizeGB: number) => {
    if (!(await confirm({ title: `Download ${name}?`, message: `About ${sizeGB} GB will be downloaded by Ollama from the Ollama model library and stored on this Mac. This can take a while on slow connections. You can delete models later with Ollama.`, confirmLabel: 'Download' }))) return;
    const id = uid();
    setPull({ model: name, status: 'Starting…', pct: 0 });
    const off = api.on('ai:pull-progress', (p: any) => p.id === id && setPull({ model: name, status: p.status, pct: p.total ? Math.round((p.completed / p.total) * 100) : 0 }));
    try {
      await api.ai.pull(name, id);
      await save({ ai: { model: name } });
      toast(`${name} is ready`);
    } catch (e: any) {
      toast(e.message, 'danger');
    } finally {
      off();
      setPull(null);
      refresh();
    }
  };
  return (
    <>
      <Card title="Optional local AI (Ollama)">
        <div className="rounded-xl bg-elev border border-line p-3 text-[12.5px] text-muted leading-relaxed mb-3">
          Everything in MYP Student Hub works without AI. If you want extra help — explaining concepts, summarising notes, generating flashcards and practice questions, or breaking assignments into subtasks — you can install <b className="text-ink">Ollama</b> (free, open source) which runs AI models directly on your Mac. Nothing is sent to the internet when you use it, and no API key or account is needed.
        </div>
        <Switch label="Use local AI features" checked={s.ai.enabled} onChange={(v) => save({ ai: { enabled: v } })} />
        <div className="flex items-center gap-2 mt-3 text-[13px]">
          <span className={cx('h-2 w-2 rounded-full', status?.running ? 'bg-ok' : 'bg-subtle')} />
          {status?.running ? `Ollama ${status.version} is running · ${status.models.length} model(s) installed` : 'Ollama not detected on this Mac'}
          <Button size="sm" variant="ghost" icon={RefreshCw} onClick={refresh}>Check again</Button>
          {ready && <Badge tone="ok">Ready</Badge>}
        </div>
        {!status?.running && (
          <div className="text-[12.5px] text-muted mt-3 space-y-1">
            <div>1. Download Ollama for macOS from <button className="text-accent underline" onClick={() => api.app.openExternal('https://ollama.com/download')}>ollama.com/download</button> (or run <code>brew install ollama</code>).</div>
            <div>2. Open the Ollama app once. It runs quietly on this Mac at 127.0.0.1:11434.</div>
            <div>3. Come back here and choose a model.</div>
          </div>
        )}
      </Card>
      {status && (
        <Card title="Model">
          <div className="text-[12.5px] text-muted mb-3">This Mac: {status.system.ramGB} GB memory · {status.system.appleSilicon ? 'Apple Silicon' : status.system.arch}. Recommended: <b className="text-ink">{status.system.recommended}</b>. Smaller models are faster but make more mistakes; always check AI output.</div>
          <div className="space-y-2">
            {status.system.options.map((m) => {
              const installed = status.models.some((x) => x.name === m.name);
              return (
                <div key={m.name} className={cx('flex items-center gap-3 border rounded-xl p-3', s.ai.model === m.name ? 'border-accent bg-accent-soft/40' : 'border-line')}>
                  <div className="flex-1">
                    <div className="text-[13.5px] font-medium">{m.label} <span className="text-muted font-normal">· {m.name} · ~{m.sizeGB} GB download · {m.minRamGB} GB+ memory</span>{m.name === status.system.recommended && <Badge tone="accent" className="ml-2">Recommended</Badge>}</div>
                    <div className="text-[12px] text-muted">{m.note}</div>
                  </div>
                  {installed ? <Button size="sm" variant={s.ai.model === m.name ? 'soft' : 'secondary'} onClick={() => save({ ai: { model: m.name } })}>{s.ai.model === m.name ? 'Selected' : 'Use'}</Button> : <Button size="sm" icon={Download} disabled={!status.running || !!pull} onClick={() => download(m.name, m.sizeGB)}>Download</Button>}
                </div>
              );
            })}
            {status.models.filter((x) => !status.system.options.some((o) => o.name === x.name)).map((m) => (
              <div key={m.name} className={cx('flex items-center gap-3 border rounded-xl p-3', s.ai.model === m.name ? 'border-accent bg-accent-soft/40' : 'border-line')}>
                <div className="flex-1 text-[13.5px]">{m.name} <span className="text-muted">· installed · {m.sizeGB} GB</span></div>
                <Button size="sm" onClick={() => save({ ai: { model: m.name } })}>{s.ai.model === m.name ? 'Selected' : 'Use'}</Button>
              </div>
            ))}
          </div>
          {pull && <div className="mt-3 text-[12.5px]"><div className="flex justify-between mb-1"><span>{pull.model}: {pull.status}</span><span>{pull.pct}%</span></div><div className="h-1.5 bg-hover rounded-full"><div className="h-full bg-accent rounded-full transition-all" style={{ width: pull.pct + '%' }} /></div></div>}
        </Card>
      )}
      <Card title="What the local model sees">
        <Switch label="Include a summary of my planner in assistant chats" checked={s.ai.share_context} onChange={(v) => save({ ai: { share_context: v } })} description="When on, titles and due dates of overdue and upcoming assignments plus indicative grades are added to each chat question. When off, only what you type is sent. Note and flashcard tools send only the note or text you choose. All of this stays on this Mac." />
      </Card>
    </>
  );
}

function About() {
  const [info, setInfo] = useState<any>(null);
  useEffect(() => {
    api.app.info().then(setInfo);
  }, []);
  return (
    <Card title="Privacy & about">
      <div className="text-[13px] text-muted space-y-2 leading-relaxed">
        <p><b className="text-ink">Your data stays under your control.</b> Student Hub stores academic records locally and supports optional account-based cloud synchronization through Supabase. Community sharing is optional.</p>
        <p>Network access is used for enabled cloud features, supported AI providers and application update checks. Local AI uses Ollama on your computer. External links open in your browser.</p>
        <p>Indicative grades are calculations from your own records. Official MYP grades are awarded by your teachers and the IB.</p>
        {info && <p className="text-[12px] text-subtle">Version {info.version} · Electron {info.electron} · {info.platform} {info.arch}</p>}
      </div>
    </Card>
  );
}

function GradingLink() {
  const { navigate } = useNav();
  return (
    <Card title="Grade conversion & GPA">
      <p className="text-[13px] text-muted mb-3">Your school’s MYP and IBDP conversion tables, how estimates are calculated, formative-evidence rules and GPA settings live in Grades → Conversion.</p>
      <div className="flex gap-2"><Button onClick={() => navigate('grades', { tab: 'conversion' })}>Open conversion settings</Button><Button variant="ghost" onClick={() => navigate('grades', { tab: 'gpa' })}>GPA</Button></div>
    </Card>
  );
}

function SoundSettings() {
  const s = useSettings();
  const save = useSave();
  return (
    <>
      <Card title="Notification sound (Mac)">
        <div className="divide-y divide-line">
          <Switch label="Play a sound with notifications" checked={s.sounds.enabled} onChange={(v) => save({ sounds: { enabled: v } })} />
        </div>
        <Field label="macOS sound" className="mt-3" hint="Built-in macOS sounds. Use “Send test notification” in Notifications to hear it."><Select value={s.sounds.notification_sound} onChange={(e) => save({ sounds: { notification_sound: e.target.value } })}>{MAC_SOUNDS.map((m) => <option key={m}>{m}</option>)}</Select></Field>
        <div className="section-title mt-4 mb-1">Sound for each kind of notification</div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2">
          {SOUND_CATEGORIES.map((c) => (
            <Field key={c} label={{ assessment: 'Assessments & exams', assignment: 'Assignments', task: 'Tasks', meeting: 'Meetings', event: 'Events', reminder: 'Reminders', study: 'Study sessions', lesson: 'Upcoming lessons' }[c]}>
              <Select value={s.sounds.by_category?.[c] ?? ''} onChange={(e) => save({ sounds: { by_category: { ...(s.sounds.by_category ?? {}), [c]: e.target.value } } })}>
                <option value="">Same as above</option>
                {MAC_SOUNDS.map((m) => <option key={m}>{m}</option>)}
              </Select>
            </Field>
          ))}
        </div>
      </Card>
      <Card title="Study timer alarm">
        <div className="grid grid-cols-2 gap-3 items-end">
          <Field label="Sound"><Select value={s.study_timer.sound} onChange={(e) => save({ study_timer: { sound: e.target.value } })}>{BUILTIN_SOUNDS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</Select></Field>
          <Button onClick={() => playSound(s.study_timer.sound, s.study_timer.volume)}>Preview</Button>
        </div>
        <Field label={`Volume ${Math.round(s.study_timer.volume * 100)}%`} className="mt-3"><input type="range" min={0} max={1} step={0.05} value={s.study_timer.volume} onChange={(e) => save({ study_timer: { volume: +e.target.value } })} className="w-72 accent-[rgb(var(--accent))]" /></Field>
        <Switch label="Repeat the alarm until stopped (max 1 minute)" checked={s.study_timer.repeat_alarm} onChange={(v) => save({ study_timer: { repeat_alarm: v } })} />
      </Card>
      <Card title="Where reminders are delivered">
        <Select value={s.sounds.deliver_on} onChange={(e) => save({ sounds: { deliver_on: e.target.value } })}><option value="all">This Mac and my iPhone</option><option value="this_device">This Mac only</option><option value="mobile_only">iPhone only (the Mac keeps them in its notification list)</option></Select>
        <div className="text-[12px] text-subtle mt-2">iPhone reminders need Account & Sync plus the push set-up in docs/CLOUD-SETUP.md. Each reminder is sent once per device.</div>
        <Switch label="Remind me 5 minutes before each lesson" checked={s.sounds.upcoming_lesson} onChange={(v) => save({ sounds: { upcoming_lesson: v } })} />
      </Card>
    </>
  );
}

function Locale() {
  const s = useSettings();
  const save = useSave();
  return (
    <Card title="Date format & language">
      <Field label="How to read typed dates like 12/10" hint="Used when you type numeric dates. Without a preference the app asks instead of guessing."><Select value={s.locale.date_format} onChange={(e) => save({ locale: { date_format: e.target.value } })}><option value="dmy">Day/Month (12/10 = 12 October)</option><option value="mdy">Month/Day (12/10 = December 10)</option><option value="ymd">Year-Month-Day</option></Select></Field>
      <Field label="Interface language" className="mt-3" hint="The interface is in English. Spanish is supported for typed dates (“mañana”, “viernes”) and for reading Spanish timetables and report cards."><Select value={s.locale.language} onChange={(e) => save({ locale: { language: e.target.value } })}><option value="en">English</option><option value="es">Español (documents and dates)</option></Select></Field>
    </Card>
  );
}

function CloudAi() {
  const s = useSettings();
  const save = useSave();
  const { toast } = useDialogs();
  const [key, setKey] = useState('');
  const [has, setHas] = useState(false);
  const web = api.platform === 'web';
  useEffect(() => {
    api.secret.has('ai_cloud_key').then(setHas).catch(() => {});
  }, []);
  const preset = PROVIDER_PRESETS.find((p) => p.id === s.ai_cloud.preset);
  return (
    <Card title="Cloud AI with your own free key (optional)">
      <div className="text-[12.5px] text-muted space-y-2 mb-3">
        <p>For the AI Assistant on any device (including iPhone, where Ollama can’t run) and for unusual document layouts. You create a free key with a provider yourself — the app has no shared key and never turns on paid use.</p>
        <p className="text-warn">What is sent: your question, earlier messages in that conversation, and only the records you tick for that message (you see a preview first). Free tiers may use what you send to improve their models and often require users to be 18+ (or a parent’s OK). Read the provider’s terms.</p>
      </div>
      <Field label="Provider">
        <select className="input" aria-label="Provider" value={s.ai_cloud.preset || (s.ai_cloud.base_url ? 'custom' : '')} onChange={(e) => {
          const p = PROVIDER_PRESETS.find((x) => x.id === e.target.value);
          save({ ai_cloud: p ? { preset: p.id, base_url: p.base_url, model: p.model } : { preset: e.target.value === 'custom' ? 'custom' : '' } });
        }}>
          <option value="">Choose…</option>
          {PROVIDER_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          <option value="custom">Other OpenAI-compatible provider{web ? ' (Mac app only)' : ''}</option>
        </select>
      </Field>
      {preset && <div className="text-[12px] text-muted mt-1.5">{preset.note} Get a key: <a className="text-accent underline" href={preset.keys} target="_blank" rel="noreferrer">{preset.keys.replace('https://', '')}</a></div>}
      <div className="grid sm:grid-cols-2 gap-3 mt-3">
        <Field label="API base URL"><Input value={s.ai_cloud.base_url} onChange={(e) => save({ ai_cloud: { base_url: e.target.value.trim(), preset: 'custom' } })} placeholder="https://…/v1" /></Field>
        <Field label="Model"><Input value={s.ai_cloud.model} onChange={(e) => save({ ai_cloud: { model: e.target.value.trim() } })} /></Field>
      </div>
      <Field label={`Your API key ${has ? (web ? '(kept until you close the app)' : '(saved in the Keychain)') : ''}`} hint={web ? 'On iPhone the key is never stored: you paste it again after closing the app.' : 'Stored encrypted with the macOS Keychain, never in settings, backups or sync.'} className="mt-3"><div className="flex gap-2"><Input type="password" aria-label="API key" value={key} onChange={(e) => setKey(e.target.value)} placeholder={has ? '••••••••' : 'Paste key'} /><Button onClick={async () => { await api.secret.set('ai_cloud_key', key); setHas(!!key); setKey(''); toast(key ? 'Key saved' : 'Key removed'); }}>{key ? 'Save' : 'Remove'}</Button></div></Field>
      <div className="divide-y divide-line mt-2">
        <Switch label="Use it for the AI Assistant chat — I understand what is sent" checked={s.ai_cloud.consent_chat} onChange={(v) => save({ ai_cloud: { consent_chat: v, ...(v ? { enabled: true } : {}) } })} />
        <Switch label="Use it to read unusual timetable/report layouts — I understand the document is sent" checked={s.ai_cloud.consent_documents} onChange={(v) => save({ ai_cloud: { consent_documents: v, ...(v ? { enabled: true } : {}) } })} />
        <Switch label="Cloud AI on" checked={s.ai_cloud.enabled} disabled={!s.ai_cloud.consent_documents && !s.ai_cloud.consent_chat} onChange={(v) => save({ ai_cloud: { enabled: v } })} />
      </div>
    </Card>
  );
}

function Updates() {
  const s = useSettings();
  const save = useSave();
  const [r, setR] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [dl, setDl] = useState<any>(null);
  const { toast } = useDialogs();
  const web = api.platform === 'web';
  useEffect(() => {
    if (dl?.state !== 'downloading') return;
    const t = setInterval(async () => setDl(await api.app.updateStatus()), 500);
    return () => clearInterval(t);
  }, [dl?.state]);
  const check = async () => { setBusy(true); try { setR(await api.app.checkUpdate()); } catch (e: any) { setR(null); toast(e.message, 'danger'); } finally { setBusy(false); } };
  return (
    <Card title="Updates">
      {web ? (
        <p className="text-[13px] text-ink">The web and iPhone app updates itself. When a new version is ready you’ll see “Reload to update” — nothing changes until you choose it.</p>
      ) : (
        <>
          <p className="text-[12.5px] text-ink mb-3">Updates come from GitHub Releases and are checked with a digital signature built into this app — anything unsigned or altered is refused. Nothing downloads or installs by itself: you choose, a verified backup is made first, the installer’s SHA-256 is checked, and macOS Gatekeeper checks the new app when you open it.</p>
          <div className="flex gap-2"><Input value={s.updates.github_repo} onChange={(e) => save({ updates: { github_repo: e.target.value.trim() } })} placeholder="owner/repository (optional — uses the built-in one)" aria-label="GitHub repository" /><Button onClick={check} disabled={busy} data-testid="update-check">{busy ? 'Checking…' : 'Check'}</Button></div>
          {r?.status === 'not-configured' && <div className="text-[12.5px] text-muted mt-2" data-testid="update-result">{r.reason}</div>}
          {r?.status === 'up-to-date' && <div className="text-[13px] mt-2" data-testid="update-result">You have the latest version ({r.current}).</div>}
          {r?.status === 'available' && (
            <div className="mt-3 rounded-lg border border-line p-3 space-y-2" data-testid="update-result">
              <div className="text-[13.5px]"><b>Version {r.latest}</b> is available (you have {r.current}). Signature verified.</div>
              {r.notes && <pre className="text-[12px] whitespace-pre-wrap max-h-40 overflow-auto bg-hover rounded p-2">{r.notes}</pre>}
              {!dl || dl.state === 'idle' || dl.state === 'error' ? (
                <>
                  {dl?.state === 'error' && <div className="text-[12.5px] text-danger">{dl.error}</div>}
                  <Button variant="primary" onClick={async () => { try { setDl(await api.app.downloadUpdate()); } catch (e: any) { toast(e.message, 'danger'); } }}>Back up my data and download ({Math.round(r.file.size / 1048576)} MB)</Button>
                </>
              ) : dl.state === 'downloading' ? (
                <div><Progress value={(dl.received / Math.max(1, dl.total)) * 100} /><div className="text-[12px] text-muted mt-1">Downloading and verifying… {Math.round(dl.received / 1048576)} / {Math.round(dl.total / 1048576)} MB</div></div>
              ) : (
                <div className="space-y-2 text-[13px]">
                  <div className="text-ok font-semibold">Downloaded and verified (SHA-256 matches the signed release). Backup saved first.</div>
                  <ol className="list-decimal pl-5 space-y-0.5"><li>Click <b>Open installer</b> — the disk image opens in Finder.</li><li>Quit MYP Student Hub.</li><li>Drag the app onto <b>Applications</b> and choose <b>Replace</b>. Your data is stored separately and is kept.</li><li>Open the new version. If macOS asks, confirm you want to open it — the app never skips that check.</li></ol>
                  <Button variant="primary" onClick={async () => { try { await api.app.openUpdate(); } catch (e: any) { toast(e.message, 'danger'); } }}>Open installer</Button>
                  <div className="text-[12px] text-muted">To go back: keep the old version’s installer from its GitHub release and restore the backup from Settings → Backups if needed.</div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </Card>
  );
}
