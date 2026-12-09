import { useState } from 'react';
import { GraduationCap, ArrowRight, ArrowLeft, Check, Plus, Bell, CalendarClock, Sparkles, X } from 'lucide-react';
import { Button, Field, Input, Select, Switch, cx, useDialogs } from '../components/ui';
import { DEFAULT_SUBJECTS } from '../../shared/schema';
import { api, db } from '../lib/api';
import { saveSettings, useSettings } from '../lib/store';
import { systemTimeZone } from '../../shared/dates';
import { defaultPeriodTemplate } from '../../shared/periods';
import type { WelcomeAccount } from './Welcome';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const COLORS = ['#4f46e5', '#db2777', '#ea580c', '#0284c7', '#7c3aed', '#059669', '#16a34a', '#0d9488', '#b45309', '#c026d3', '#dc2626', '#475569'];
const thisYear = () => {
  const d = new Date();
  const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}–${y + 1}`;
};

interface SubjDraft {
  name: string;
  color: string;
  on: boolean;
  target: number | null;
  criteria: [string, string, string, string];
  active?: ('A' | 'B' | 'C' | 'D')[];
  boundaries?: number[];
}

export function Onboarding({ account }: { account?: WelcomeAccount | null } = {}) {
  const s = useSettings();
  const { toast } = useDialogs();
  const [step, setStep] = useState(account ? 1 : 0);
  const [profile, setProfile] = useState({ ...s.profile, name: s.profile.name || account?.name || '', academic_year: s.profile.academic_year || thisYear() });
  const [subjects, setSubjects] = useState<SubjDraft[]>(
    DEFAULT_SUBJECTS.map((d) => ({ name: d.name, color: d.color, on: !['French', 'Spanish'].includes(d.name), target: 6, criteria: d.criteria, active: d.active, boundaries: d.boundaries })),
  );
  const [custom, setCustom] = useState('');
  const [study, setStudy] = useState(s.study);
  const [notif, setNotif] = useState(s.notifications);
  const [tz, setTz] = useState(s.timezone || systemTimeZone());
  const [busy, setBusy] = useState(false);
  const zones: string[] = (Intl as any).supportedValuesOf ? (Intl as any).supportedValuesOf('timeZone') : [tz];

  const steps = ['Welcome', 'Profile', 'Subjects', 'Study time', 'Reminders'];
  const finish = async () => {
    setBusy(true);
    try {
      const chosen = subjects.filter((x) => x.on);
      // v2: every workspace is an academic year. Dates come from the year name; they can be edited later.
      const m = profile.academic_year.match(/(\d{4})\D+(\d{2,4})/);
      const y1 = m ? +m[1] : new Date().getFullYear();
      const y2 = m ? (m[2].length === 2 ? 2000 + +m[2] : +m[2]) : y1 + 1;
      await saveSettings({ timezone: tz });
      await api.years.start({
        name: profile.academic_year || `${y1}–${y2}`, start_date: `${y1}-08-01`, end_date: `${y2}-06-30`, grade_level: profile.grade_level,
        programme: 'myp', programme_year: Number(profile.programme_year.match(/\d/)?.[0] ?? 5), school: profile.school,
        periods: defaultPeriodTemplate(`${y1}-08-01`, `${y2}-06-30`),
        subjects: chosen.map((x) => ({ name: x.name, color: x.color, target_grade: x.target, criteria_names: { A: x.criteria[0], B: x.criteria[1], C: x.criteria[2], D: x.criteria[3] }, ...(x.active ? { active_criteria: x.active } : {}) })),
      });
      for (const x of chosen.filter((c) => c.boundaries)) {
        const created = (await db.list('subjects')).find((s: any) => s.name === x.name && !s.boundaries);
        if (created) await db.update('subjects', created.id, { boundaries: x.boundaries });
      }
      await saveSettings({ profile, study, notifications: notif, timezone: tz });
      if (account) {
        // New account + new workspace: link it now (nothing else is on this device, so there is nothing to merge).
        try {
          const r = await api.cloud.cmd('link', { userId: account.userId });
          if (r && !r.ok) toast('Your workspace is saved here. Some records haven’t reached the cloud yet — they will sync automatically.', 'info');
        } catch (e: any) {
          toast(`Saved on this device. Sync will start from Account & Sync: ${e.message}`, 'info');
        }
      }
      await saveSettings({ onboarded: true });
      toast(`Welcome${profile.name ? ', ' + profile.name : ''}!`);
    } catch (e: any) {
      toast(e.message, 'danger');
      setBusy(false);
    }
  };

  return (
    <div className="h-full flex flex-col" data-page="onboarding">
      <div className="drag h-10 shrink-0" />
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[720px] mx-auto px-8 pb-16">
          <div className="flex items-center gap-2 mb-10 mt-4">
            {steps.map((l, i) => (
              <div key={l} className="flex items-center gap-2 flex-1">
                <div className={cx('h-1.5 rounded-full flex-1 transition-colors', i <= step ? 'bg-accent' : 'bg-line')} />
              </div>
            ))}
          </div>

          {step === 0 && (
            <div className="text-center pt-8 animate-in">
              <div className="mx-auto h-16 w-16 rounded-2xl bg-gradient-to-br from-[#6d5efc] to-[#3b2fc9] flex items-center justify-center shadow-pop mb-6">
                <GraduationCap size={30} className="text-white" />
              </div>
              <h1 className="text-[30px] font-semibold tracking-tight">Welcome to MYP Student Hub</h1>
              <p className="text-muted mt-3 text-[15px] max-w-md mx-auto leading-relaxed">Your deadlines, MYP criteria, study plan and revision in one calm place. Everything stays on this device unless you sign in to sync — no subscription.</p>
              <div className="grid grid-cols-3 gap-3 mt-10 text-left">
                {[
                  [CalendarClock, 'Plan', 'A study planner that spreads work before each deadline.'],
                  [Bell, 'Remember', 'Native Mac reminders for homework, tests and projects.'],
                  [Sparkles, 'Improve', 'Criterion-based grade tracking with transparent maths.'],
                ].map(([I, t, d]: any) => (
                  <div key={t} className="card p-4">
                    <I size={18} className="text-accent mb-2" />
                    <div className="font-semibold text-[13.5px]">{t}</div>
                    <div className="text-[12.5px] text-muted mt-1 leading-relaxed">{d}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="animate-in space-y-5">
              <Heading title="About you" sub="Used for greetings and your academic profile. You can change all of this later in Settings." />
              <Field label="Preferred name">
                <Input data-autofocus value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} placeholder="What should we call you?" />
              </Field>
              <div className="grid grid-cols-3 gap-3">
                <Field label="Academic year">
                  <Input value={profile.academic_year} onChange={(e) => setProfile({ ...profile, academic_year: e.target.value })} />
                </Field>
                <Field label="Grade level">
                  <Select value={profile.grade_level} onChange={(e) => setProfile({ ...profile, grade_level: e.target.value })}>
                    {['Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'].map((g) => (
                      <option key={g}>{g}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Programme year">
                  <Select value={profile.programme_year} onChange={(e) => setProfile({ ...profile, programme_year: e.target.value })}>
                    {[1, 2, 3, 4, 5].map((y) => (
                      <option key={y}>MYP Year {y}</option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label="School (optional)">
                <Input value={profile.school} onChange={(e) => setProfile({ ...profile, school: e.target.value })} />
              </Field>
              <Field label="Your academic goals (optional)" hint="e.g. “Get a 6 or 7 in sciences and finish my Personal Project early.”">
                <textarea className="input" rows={3} value={profile.goals} onChange={(e) => setProfile({ ...profile, goals: e.target.value })} />
              </Field>
            </div>
          )}

          {step === 2 && (
            <div className="animate-in">
              <Heading title="Your subjects" sub="Choose your subjects and a target MYP grade for each. Criterion names follow the MYP subject guides and can be edited later." />
              <div className="grid grid-cols-2 gap-2">
                {subjects.map((x, i) => (
                  <div key={x.name + i} className={cx('card px-3 py-2.5 flex items-center gap-3 transition-opacity', !x.on && 'opacity-55')}>
                    <button
                      aria-label={(x.on ? 'Remove ' : 'Add ') + x.name}
                      onClick={() => setSubjects(subjects.map((y, j) => (j === i ? { ...y, on: !y.on } : y)))}
                      className={cx('h-5 w-5 rounded-md flex items-center justify-center border-[1.5px]', x.on ? 'border-transparent' : 'border-subtle')}
                      style={x.on ? { background: x.color } : undefined}
                    >
                      {x.on && <Check size={12} strokeWidth={3} className="text-white" />}
                    </button>
                    <span className="flex-1 text-[13.5px] font-medium truncate">{x.name}</span>
                    <label className="flex items-center gap-1 text-[12px] text-muted">
                      Target
                      <select
                        className="bg-transparent text-ink font-semibold"
                        value={x.target ?? ''}
                        disabled={!x.on}
                        onChange={(e) => setSubjects(subjects.map((y, j) => (j === i ? { ...y, target: e.target.value ? +e.target.value : null } : y)))}
                      >
                        <option value="">–</option>
                        {[7, 6, 5, 4, 3, 2, 1].map((g) => (
                          <option key={g}>{g}</option>
                        ))}
                      </select>
                    </label>
                    {i >= DEFAULT_SUBJECTS.length && (
                      <button aria-label="Delete custom subject" className="text-subtle hover:text-danger" onClick={() => setSubjects(subjects.filter((_, j) => j !== i))}>
                        <X size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <form
                className="flex gap-2 mt-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!custom.trim()) return;
                  setSubjects([...subjects, { name: custom.trim().slice(0, 80), color: COLORS[subjects.length % COLORS.length], on: true, target: 6, criteria: ['Criterion A', 'Criterion B', 'Criterion C', 'Criterion D'] }]);
                  setCustom('');
                }}
              >
                <Input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Add another subject (e.g. Visual Arts, Music, Drama)" />
                <Button icon={Plus} type="submit">
                  Add
                </Button>
              </form>
            </div>
          )}

          {step === 3 && (
            <div className="animate-in space-y-5">
              <Heading title="When do you study?" sub="The planner only schedules study inside these times and never more than your daily limit." />
              <div>
                <span className="label">Study days</span>
                <div className="flex gap-1.5">
                  {DAYS.map((d, i) => (
                    <button
                      key={d}
                      onClick={() => setStudy({ ...study, days: study.days.includes(i) ? study.days.filter((x) => x !== i) : [...study.days, i] })}
                      className={cx('h-9 w-12 rounded-lg text-[13px] font-medium border transition-colors', study.days.includes(i) ? 'bg-accent text-accent-ink border-accent' : 'border-line text-muted hover:bg-hover')}
                      aria-pressed={study.days.includes(i)}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Usual study window starts">
                  <Input type="time" value={study.default_window.start} onChange={(e) => setStudy({ ...study, default_window: { ...study.default_window, start: e.target.value } })} />
                </Field>
                <Field label="Ends">
                  <Input type="time" value={study.default_window.end} onChange={(e) => setStudy({ ...study, default_window: { ...study.default_window, end: e.target.value } })} />
                </Field>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Field label="Session length (min)">
                  <Input type="number" min={15} max={180} value={study.session_minutes} onChange={(e) => setStudy({ ...study, session_minutes: clamp(+e.target.value, 15, 180) })} />
                </Field>
                <Field label="Break between (min)">
                  <Input type="number" min={0} max={60} value={study.break_minutes} onChange={(e) => setStudy({ ...study, break_minutes: clamp(+e.target.value, 0, 60) })} />
                </Field>
                <Field label="Max per day (min)">
                  <Input type="number" min={15} max={900} step={15} value={study.max_daily_minutes} onChange={(e) => setStudy({ ...study, max_daily_minutes: clamp(+e.target.value, 15, 900) })} />
                </Field>
              </div>
              <p className="text-[12.5px] text-muted">You can set different hours for each day of the week in Settings → Study.</p>
            </div>
          )}

          {step === 4 && (
            <div className="animate-in space-y-4">
              <Heading title="Reminders" sub="Reminders are local Mac notifications — free, private, and no account needed." />
              <div className="card px-4 divide-y divide-line">
                <Switch label="Enable reminders" checked={notif.enabled} onChange={(v) => setNotif({ ...notif, enabled: v })} description="Homework 1 day and 3 hours before; assessments, projects and exams 7, 3 and 1 day before. Adjustable per assignment." />
                <Switch label="Morning priorities" checked={notif.daily_enabled} onChange={(v) => setNotif({ ...notif, daily_enabled: v })} description={`A summary of today's work at ${notif.daily_time}.`} />
                <Switch label="Overdue nudges" checked={notif.overdue_enabled} onChange={(v) => setNotif({ ...notif, overdue_enabled: v })} description={`Once a day at ${notif.overdue_time} if anything is overdue.`} />
                <Switch label="Weekly planning" checked={notif.weekly_enabled} onChange={(v) => setNotif({ ...notif, weekly_enabled: v })} description="Sunday evening reminder to plan the week." />
                <Switch label={`Quiet hours (${notif.quiet_start}–${notif.quiet_end})`} checked={notif.quiet_enabled} onChange={(v) => setNotif({ ...notif, quiet_enabled: v })} description="Reminders that fall in quiet hours are delivered when they end." />
              </div>
              <div className="flex items-center gap-3">
                <Button icon={Bell} onClick={() => api.notify.test()}>
                  Send a test notification
                </Button>
                <span className="text-[12.5px] text-muted">macOS may ask for permission the first time.</span>
              </div>
              <Field label="Time zone" hint="Deadlines and reminders use this time zone.">
                <Select value={tz} onChange={(e) => setTz(e.target.value)}>
                  {zones.map((z) => (
                    <option key={z}>{z}</option>
                  ))}
                </Select>
              </Field>
            </div>
          )}

          <div className="flex justify-between mt-10">
            {step > 0 ? (
              <Button icon={ArrowLeft} variant="ghost" onClick={() => setStep(step - 1)}>
                Back
              </Button>
            ) : (
              <span />
            )}
            {step < steps.length - 1 ? (
              <Button variant="primary" size="lg" onClick={() => setStep(step + 1)} disabled={step === 2 && !subjects.some((x) => x.on)}>
                {step === 0 ? 'Get started' : 'Continue'} <ArrowRight size={15} />
              </Button>
            ) : (
              <Button variant="primary" size="lg" onClick={finish} disabled={busy}>
                Finish setup <Check size={15} />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, Number.isFinite(n) ? n : a));
function Heading({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="mb-6">
      <h2 className="text-[24px] font-semibold tracking-tight">{title}</h2>
      <p className="text-muted mt-1.5 text-[14px]">{sub}</p>
    </div>
  );
}
