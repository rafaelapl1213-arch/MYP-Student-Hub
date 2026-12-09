import { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Cell } from 'recharts';
import { format, parseISO } from 'date-fns';
import { Card, Empty, PageHeader, Segmented, Stat, cx } from '../components/ui';
import { useNow, useSettings, useSubjects } from '../lib/store';
import { useAppData } from '../lib/appdata';
import { tooltipStyle } from './Grades';
import { addDays, startOfWeek, wallMinutes, humanDuration, diffDays } from '../../shared/dates';
import { summariseSubject, assessmentTotal } from '../../shared/grades';
import { workloadByDay } from '../../shared/planner';
import { isOverdue, recommendations } from '../../shared/insights';
import { CRITERIA } from '../../shared/schema';

const axis = { fontSize: 11, stroke: 'rgb(var(--subtle))', tickLine: false, axisLine: false } as const;

export function Analytics() {
  const d = useAppData();
  const settings = useSettings();
  const { today, wall } = useNow();
  const { active, get } = useSubjects();
  const [weeks, setWeeks] = useState<'4' | '8' | '12'>('8');
  const nW = +weeks;
  const ws0 = startOfWeek(today, settings.appearance.week_starts_monday);
  const weekStarts = Array.from({ length: nW }, (_, i) => addDays(ws0, -7 * (nW - 1 - i)));
  const from = weekStarts[0];

  const studyMinOnDay = (day: string) =>
    d.focus.filter((f) => f.kind === 'focus' && f.started_at.slice(0, 10) === day).reduce((t, f) => t + f.focus_minutes, 0) +
    d.sessions.filter((s) => s.status === 'completed' && s.start.slice(0, 10) === day).reduce((t, s) => t + (s.actual_minutes || wallMinutes(s.end) - wallMinutes(s.start)), 0);

  const weekly = useMemo(
    () =>
      weekStarts.map((ws) => {
        const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
        const studied = days.reduce((t, x) => t + studyMinOnDay(x), 0);
        const planned = d.sessions.filter((s) => s.status !== 'cancelled' && s.start.slice(0, 10) >= ws && s.start.slice(0, 10) < addDays(ws, 7)).reduce((t, s) => t + wallMinutes(s.end) - wallMinutes(s.start), 0);
        const completedPlanned = d.sessions.filter((s) => s.status === 'completed' && s.start.slice(0, 10) >= ws && s.start.slice(0, 10) < addDays(ws, 7)).reduce((t, s) => t + wallMinutes(s.end) - wallMinutes(s.start), 0);
        const completed = d.assignments.filter((a) => a.completed_at && a.completed_at.slice(0, 10) >= ws && a.completed_at.slice(0, 10) < addDays(ws, 7)).length;
        return { week: format(parseISO(ws), 'd MMM'), hours: +(studied / 60).toFixed(1), planned: +(planned / 60).toFixed(1), completedPlanned: +(completedPlanned / 60).toFixed(1), completed };
      }),
    [d, weeks, today],
  );
  const workload = workloadByDay(d.assignments, today, 14).map((x) => ({ day: format(parseISO(x.date), 'EEE d'), hours: +(x.minutes / 60).toFixed(1), count: x.count }));
  const bySubject = active.map((s) => {
    const sum = summariseSubject(d.assessments, s);
    const studied = d.focus.filter((f) => f.kind === 'focus' && f.subject_id === s.id && f.started_at.slice(0, 10) >= from).reduce((t, f) => t + f.focus_minutes, 0) + d.sessions.filter((x) => x.status === 'completed' && x.subject_id === s.id && x.start.slice(0, 10) >= from).reduce((t, x) => t + (x.actual_minutes || wallMinutes(x.end) - wallMinutes(x.start)), 0);
    return { name: s.name.length > 12 ? s.name.slice(0, 11) + '…' : s.name, full: s.name, color: s.color, grade: sum.teacherGrade ?? sum.indicativeGrade, target: s.target_grade, hours: +(studied / 60).toFixed(1) };
  });
  const byCriterion = CRITERIA.map((c) => {
    const row: Record<string, any> = { criterion: c };
    for (const s of active) {
      const cs = summariseSubject(d.assessments, s).criteria.find((x) => x.criterion === c);
      if (cs?.mean != null) row[s.name] = cs.mean;
    }
    return row;
  });
  const trend = d.assessments
    .filter((a) => a.source === 'assessment')
    .map((a) => ({ a, t: assessmentTotal(a, get(a.subject_id)) }))
    .filter((x) => x.t.complete)
    .sort((x, y) => x.a.date.localeCompare(y.a.date))
    .map((x) => ({ date: x.a.date, label: format(parseISO(x.a.date), 'd MMM'), [get(x.a.subject_id)?.name ?? '?']: x.t.grade, title: x.a.title }));
  const trendSubjects = [...new Set(d.assessments.filter((a) => a.source === 'assessment').map((a) => get(a.subject_id)?.name).filter(Boolean))] as string[];

  const totalCompleted = d.assignments.filter((a) => a.status === 'done').length;
  const od = d.assignments.filter((a) => isOverdue(a, wall)).length;
  const onTime = d.assignments.filter((a) => a.status === 'done' && a.completed_at && a.due_date && a.completed_at.slice(0, 10) <= a.due_date).length;
  const withDue = d.assignments.filter((a) => a.status === 'done' && a.completed_at && a.due_date).length;
  const last30 = Array.from({ length: 35 }, (_, i) => addDays(today, -34 + i));
  const activeDays = last30.slice(-30).filter((x) => studyMinOnDay(x) > 0).length;
  const totalStudied = weekly.reduce((t, w) => t + w.hours, 0);
  const plannedTotal = weekly.reduce((t, w) => t + w.planned, 0);
  const completedPlannedTotal = weekly.reduce((t, w) => t + w.completedPlanned, 0);
  const hasAny = d.assignments.length || d.focus.length || d.sessions.length || d.assessments.length;
  const recs = recommendations(d, wall, settings);

  if (!hasAny) return (<div><PageHeader title="Analytics" /><div className="card"><Empty icon={BarChart3} title="No data yet">Analytics are calculated only from what you record — assignments, study sessions, focus time and assessment results. Nothing is estimated or invented.</Empty></div></div>);

  return (
    <div>
      <PageHeader title="Analytics" subtitle="Calculated only from your own records." actions={<Segmented value={weeks} onChange={setWeeks} options={[{ value: '4', label: '4 weeks' }, { value: '8', label: '8 weeks' }, { value: '12', label: '12 weeks' }]} />} />
      <div className="grid grid-cols-5 gap-3 mb-4">
        <Stat label="Completed assignments" value={totalCompleted} hint={withDue ? `${Math.round((onTime / withDue) * 100)}% on time` : undefined} />
        <Stat label="Overdue now" value={od} tone={od ? 'danger' : undefined} />
        <Stat label={`Studied (${weeks} wk)`} value={`${totalStudied.toFixed(1)} h`} />
        <Stat label="Planned → completed" value={plannedTotal ? `${Math.round((completedPlannedTotal / plannedTotal) * 100)}%` : '–'} hint={plannedTotal ? `${completedPlannedTotal.toFixed(1)} of ${plannedTotal.toFixed(1)} h` : 'No sessions planned'} />
        <Stat label="Study days (30 d)" value={`${activeDays}/30`} hint="Days with any study logged" />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Card title="Weekly study hours">
          <div className="h-[220px]"><ResponsiveContainer><AreaChart data={weekly} margin={{ left: -20, right: 6, top: 8 }}><defs><linearGradient id="g1" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="rgb(var(--accent))" stopOpacity={0.35} /><stop offset="100%" stopColor="rgb(var(--accent))" stopOpacity={0} /></linearGradient></defs><CartesianGrid stroke="rgb(var(--line))" strokeDasharray="3 3" vertical={false} /><XAxis dataKey="week" {...axis} /><YAxis {...axis} /><Tooltip contentStyle={tooltipStyle} /><Area type="monotone" dataKey="hours" name="Hours studied" stroke="rgb(var(--accent))" strokeWidth={2} fill="url(#g1)" /></AreaChart></ResponsiveContainer></div>
        </Card>
        <Card title="Planned vs completed study (hours)">
          <div className="h-[220px]"><ResponsiveContainer><BarChart data={weekly} margin={{ left: -20, right: 6, top: 8 }}><CartesianGrid stroke="rgb(var(--line))" strokeDasharray="3 3" vertical={false} /><XAxis dataKey="week" {...axis} /><YAxis {...axis} /><Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgb(var(--hover))' }} /><Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 11 }} /><Bar dataKey="planned" name="Planned" fill="rgb(var(--line))" radius={[4, 4, 0, 0]} /><Bar dataKey="completedPlanned" name="Completed" fill="rgb(var(--ok))" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
        </Card>
        <Card title="Upcoming workload (next 14 days, estimated hours by due date)">
          <div className="h-[220px]"><ResponsiveContainer><BarChart data={workload} margin={{ left: -20, right: 6, top: 8 }}><CartesianGrid stroke="rgb(var(--line))" strokeDasharray="3 3" vertical={false} /><XAxis dataKey="day" {...axis} interval={1} /><YAxis {...axis} /><Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgb(var(--hover))' }} formatter={(v: any, n: any, p: any) => [`${v} h (${p.payload.count} due)`, 'Work']} /><Bar dataKey="hours" fill="rgb(var(--warn))" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
        </Card>
        <Card title="Completed assignments per week">
          <div className="h-[220px]"><ResponsiveContainer><LineChart data={weekly} margin={{ left: -20, right: 6, top: 8 }}><CartesianGrid stroke="rgb(var(--line))" strokeDasharray="3 3" vertical={false} /><XAxis dataKey="week" {...axis} /><YAxis allowDecimals={false} {...axis} /><Tooltip contentStyle={tooltipStyle} /><Line type="monotone" dataKey="completed" name="Completed" stroke="rgb(var(--ok))" strokeWidth={2} dot={{ r: 3 }} /></LineChart></ResponsiveContainer></div>
        </Card>
        <Card title="Performance and study time by subject">
          {bySubject.some((s) => s.grade !== null || s.hours) ? (
            <div className="h-[240px]"><ResponsiveContainer><BarChart data={bySubject} margin={{ left: -20, right: 6, top: 8 }}><CartesianGrid stroke="rgb(var(--line))" strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" {...axis} interval={0} angle={-25} textAnchor="end" height={50} /><YAxis yAxisId="g" domain={[0, 7]} {...axis} /><YAxis yAxisId="h" orientation="right" {...axis} /><Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgb(var(--hover))' }} labelFormatter={(_, p: any) => p?.[0]?.payload.full} /><Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 11 }} /><Bar yAxisId="g" dataKey="grade" name="Indicative grade" radius={[4, 4, 0, 0]}>{bySubject.map((s) => <Cell key={s.full} fill={s.color} />)}</Bar><Bar yAxisId="h" dataKey="hours" name="Hours studied" fill="rgb(var(--line))" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
          ) : <Empty compact icon={BarChart3} title="No grades or study time recorded yet" />}
        </Card>
        <Card title="Average level by criterion">
          {byCriterion.some((r) => Object.keys(r).length > 1) ? (
            <div className="h-[240px]"><ResponsiveContainer><BarChart data={byCriterion} margin={{ left: -20, right: 6, top: 8 }}><CartesianGrid stroke="rgb(var(--line))" strokeDasharray="3 3" vertical={false} /><XAxis dataKey="criterion" {...axis} /><YAxis domain={[0, 8]} {...axis} /><Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgb(var(--hover))' }} /><Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 11 }} />{active.filter((s) => byCriterion.some((r) => r[s.name] !== undefined)).map((s) => <Bar key={s.id} dataKey={s.name} fill={s.color} radius={[3, 3, 0, 0]} />)}</BarChart></ResponsiveContainer></div>
          ) : <Empty compact icon={BarChart3} title="No criterion levels recorded yet" />}
        </Card>
        <Card title="Assessment trend (grade per fully-assessed task)">
          {trend.length ? (
            <div className="h-[220px]"><ResponsiveContainer><LineChart data={trend} margin={{ left: -20, right: 6, top: 8 }}><CartesianGrid stroke="rgb(var(--line))" strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" {...axis} /><YAxis domain={[0, 7]} {...axis} /><Tooltip contentStyle={tooltipStyle} labelFormatter={(_, p: any) => p?.[0]?.payload.title} /><Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 11 }} />{trendSubjects.map((n) => <Line key={n} dataKey={n} connectNulls stroke={active.find((s) => s.name === n)?.color} strokeWidth={2} dot={{ r: 3 }} />)}</LineChart></ResponsiveContainer></div>
          ) : <Empty compact icon={BarChart3} title="No fully-assessed tasks yet">A task appears here when all its criteria have a recorded level.</Empty>}
        </Card>
        <Card title="Study consistency (last 5 weeks)">
          <div className="grid grid-cols-7 gap-1.5">
            {last30.map((x) => {
              const m = studyMinOnDay(x);
              const lvl = m === 0 ? 0 : m < 30 ? 1 : m < 60 ? 2 : m < 120 ? 3 : 4;
              return <div key={x} title={`${x}: ${humanDuration(m)}`} className={cx('aspect-square rounded-md', x === today && 'ring-2 ring-accent/50')} style={{ background: lvl ? `rgb(var(--accent) / ${0.15 + lvl * 0.2})` : 'rgb(var(--hover))' }} />;
            })}
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-subtle mt-2">Less {[0, 1, 2, 3, 4].map((l) => <span key={l} className="h-3 w-3 rounded" style={{ background: l ? `rgb(var(--accent) / ${0.15 + l * 0.2})` : 'rgb(var(--hover))' }} />)} More</div>
          {recs.length > 0 && <div className="mt-4 text-[12.5px] text-muted space-y-1">{recs.slice(0, 3).map((r) => <div key={r.id}>• <b className="text-ink">{r.title}</b> — {r.detail}</div>)}</div>}
        </Card>
      </div>
      <div className="text-[11.5px] text-subtle mt-4">Data window starts {from} ({diffDays(today, from) + 1} days). Indicative grades are not official IB grades.</div>
    </div>
  );
}
