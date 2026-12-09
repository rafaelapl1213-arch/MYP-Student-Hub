import { useMemo, useState } from 'react';
import { Plus, GraduationCap, Info, FlaskConical, Table2 } from 'lucide-react';
import { CartesianGrid, Legend, Line, LineChart, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Card, Empty, PageHeader, Segmented, Select, SubjectDot, cx, Badge, Modal } from '../components/ui';
import { useEditors } from '../components/editors';
import { useNav } from '../lib/nav';
import { useSubjects, useTable } from '../lib/store';
import { summariseSubject, assessmentTotal, gradeFromTotal, pathToTarget, activeCriteria, boundariesFor, BOUNDARY_TABLE, type Method } from '../../shared/grades';
import type { Assessment, Subject, Criterion } from '../../shared/schema';
import { db } from '../lib/api';
import { fmtDay } from '../lib/format';

const SRC: Record<string, { label: string; tone: any }> = {
  assessment: { label: 'Result', tone: 'accent' },
  estimate: { label: 'Estimate', tone: 'warn' },
  teacher_confirmed: { label: 'Teacher-confirmed', tone: 'ok' },
  hypothetical: { label: 'Hypothetical', tone: 'muted' },
};
export const tooltipStyle = { background: 'rgb(var(--panel))', border: '1px solid rgb(var(--line))', borderRadius: 10, fontSize: 12, color: 'rgb(var(--ink))' };

export function GradeChip({ g, target, size = 'md', title }: { g: number | null; target?: number | null; size?: 'md' | 'lg'; title?: string }) {
  return (
    <span title={title} className={cx('rounded-xl flex items-center justify-center font-semibold tabular', size === 'lg' ? 'h-14 w-14 text-[26px]' : 'h-8 w-8 text-[14px]', g === null ? 'bg-hover text-subtle' : target && g < target ? 'bg-warn/15 text-warn' : 'bg-ok/15 text-ok')}>
      {g ?? '–'}
    </span>
  );
}

export function Grades() {
  const assessments = useTable('assessments');
  const { active } = useSubjects();
  const ed = useEditors();
  const { navigate } = useNav();
  const [method, setMethod] = useState<Method>('latest');
  const [boundaries, setBoundaries] = useState(false);

  return (
    <div>
      <PageHeader
        title="Grades"
        subtitle="Criterion-based MYP tracking. Indicative grades are calculated from your records and are not official IB grades."
        actions={
          <>
            <Button icon={Table2} variant="ghost" onClick={() => setBoundaries(true)}>Grade boundaries</Button>
            <Button variant="primary" icon={Plus} onClick={() => ed.open({ kind: 'assessment', initial: {} })} kbd="⌘⇧G">Record result</Button>
          </>
        }
      />
      <div className="flex items-center gap-3 mb-4 text-[13px]">
        <span className="text-muted">Indicative level per criterion uses</span>
        <Segmented size="sm" value={method} onChange={setMethod} options={[{ value: 'latest', label: 'Most recent' }, { value: 'mean', label: 'Average' }, { value: 'best', label: 'Highest' }]} />
      </div>
      {!active.length ? (
        <Empty icon={GraduationCap} title="No subjects yet">Add subjects in Settings to start tracking grades.</Empty>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          {active.map((s) => (
            <SubjectGradeCard key={s.id} s={s} assessments={assessments} method={method} onOpen={() => navigate('subject', { id: s.id })} />
          ))}
        </div>
      )}
      <Card title="All records" className="mt-4">
        <AssessmentTable list={assessments} />
      </Card>
      <Modal open={boundaries} onClose={() => setBoundaries(false)} title="MYP grade boundaries" width={420}>
        <p className="text-[13px] text-muted mb-3">Standard boundaries for the sum of four criteria (A–D), each 0–8. Subjects with different criteria (e.g. the Personal Project) can use custom boundaries in their subject settings.</p>
        <table className="w-full text-[13px]">
          <thead><tr className="text-left text-muted"><th className="py-1.5">Criteria total</th><th>MYP grade</th></tr></thead>
          <tbody>
            {BOUNDARY_TABLE.map((r) => (
              <tr key={r.grade} className="border-t border-line"><td className="py-1.5 tabular">{r.min}–{r.max}</td><td className="font-semibold">{r.grade}</td></tr>
            ))}
          </tbody>
        </table>
      </Modal>
    </div>
  );
}

function SubjectGradeCard({ s, assessments, method, onOpen }: { s: Subject; assessments: Assessment[]; method: Method; onOpen: () => void }) {
  const sum = summariseSubject(assessments, s, method);
  const crit = activeCriteria(s);
  return (
    <div className="card p-4 hover:shadow-pop transition-shadow cursor-pointer" onClick={onOpen}>
      <div className="flex items-center gap-3">
        <SubjectDot color={s.color} size={10} />
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-[14px] truncate">{s.name}</div>
          <div className="text-[12px] text-muted">{sum.criteria.reduce((t, c) => t + c.count, 0)} criterion results{s.target_grade ? ` · target ${s.target_grade}` : ''}</div>
        </div>
        <div className="text-right">
          <GradeChip g={sum.teacherGrade ?? sum.indicativeGrade} target={s.target_grade} title={sum.teacherGrade !== null ? 'Teacher-confirmed' : 'Indicative'} />
        </div>
      </div>
      <div className="grid gap-2 mt-4" style={{ gridTemplateColumns: `repeat(${crit.length}, 1fr)` }}>
        {sum.criteria.map((c) => (
          <div key={c.criterion} className="rounded-lg bg-elev border border-line px-2.5 py-2" title={s.criteria_names[c.criterion]}>
            <div className="text-[11px] text-subtle font-semibold">{c.criterion}</div>
            <div className="text-[18px] font-semibold tabular leading-tight">{c.latest !== null ? (method === 'mean' ? c.mean : method === 'best' ? c.best : c.latest) : '–'}<span className="text-[11px] text-subtle font-normal">/8</span></div>
            <div className="h-1 rounded-full bg-hover mt-1"><div className="h-full rounded-full" style={{ width: `${((method === 'mean' ? c.mean : method === 'best' ? c.best : c.latest) ?? 0) * 12.5}%`, background: s.color }} /></div>
          </div>
        ))}
      </div>
      <div className="text-[11.5px] text-subtle mt-3 leading-relaxed">{sum.explanation[0]}</div>
      <div className="flex gap-2 mt-2 text-[11.5px]">
        {sum.teacherTotal !== null && <Badge tone="ok">Teacher-confirmed {sum.teacherTotal} → {sum.teacherGrade}</Badge>}
        {sum.estimateTotal !== null && <Badge tone="warn">Your estimate {sum.estimateTotal} → {sum.estimateGrade}</Badge>}
      </div>
    </div>
  );
}

export function AssessmentTable({ list, showSubject = true }: { list: Assessment[]; showSubject?: boolean }) {
  const { get } = useSubjects();
  const ed = useEditors();
  const [src, setSrc] = useState('');
  const rows = list.filter((a) => !src || a.source === src).sort((a, b) => b.date.localeCompare(a.date));
  if (!list.length) return <Empty compact icon={GraduationCap} title="No assessment records yet" action={<Button size="sm" icon={Plus} onClick={() => ed.open({ kind: 'assessment', initial: {} })}>Record a result</Button>}>Enter criterion levels from marked work, your own estimates, or teacher-confirmed levels.</Empty>;
  return (
    <div>
      <Select className="!w-48 !h-8 mb-2" value={src} onChange={(e) => setSrc(e.target.value)} aria-label="Record type">
        <option value="">All record types</option>
        {Object.entries(SRC).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
      </Select>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-left text-[12px] text-muted border-b border-line">
            <th className="py-2 font-medium">Date</th>
            {showSubject && <th className="font-medium">Subject</th>}
            <th className="font-medium">Task</th>
            <th className="font-medium">Type</th>
            {(['A', 'B', 'C', 'D'] as Criterion[]).map((c) => <th key={c} className="font-medium text-center w-10">{c}</th>)}
            <th className="font-medium text-center">Total</th>
            <th className="font-medium text-center">Grade*</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => {
            const s = get(a.subject_id);
            const t = assessmentTotal(a, s);
            return (
              <tr key={a.id} className="border-b border-line/70 hover:bg-hover cursor-pointer" onClick={() => ed.open({ kind: 'assessment', initial: a })}>
                <td className="py-2 text-muted tabular whitespace-nowrap">{fmtDay(a.date)}</td>
                {showSubject && <td><span className="flex items-center gap-1.5"><SubjectDot color={s?.color} />{s?.name}</span></td>}
                <td className="max-w-[220px] truncate">{a.title}</td>
                <td><Badge tone={SRC[a.source].tone}>{SRC[a.source].label}</Badge></td>
                {(['A', 'B', 'C', 'D'] as Criterion[]).map((c) => (
                  <td key={c} className="text-center tabular">{a.levels[c] ?? <span className="text-subtle">–</span>}{a.levels[c] !== null && a.max_levels[c] !== 8 && <span className="text-subtle text-[10px]">/{a.max_levels[c]}</span>}</td>
                ))}
                <td className="text-center tabular">{t.total ?? <span className="text-subtle">–</span>}</td>
                <td className="text-center font-semibold">{t.grade ?? <span className="text-subtle font-normal">–</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="text-[11.5px] text-subtle mt-2">* Grade from this task's total only when every criterion was assessed. Not an official IB grade.</div>
    </div>
  );
}

export function CriterionCharts({ s, assessments }: { s: Subject; assessments: Assessment[] }) {
  const sum = summariseSubject(assessments, s, 'mean');
  const crit = activeCriteria(s);
  const recorded = assessments.filter((a) => a.subject_id === s.id && a.source === 'assessment').sort((a, b) => a.date.localeCompare(b.date));
  const trend = recorded.map((a) => ({ date: a.date.slice(5), title: a.title, ...Object.fromEntries(crit.map((c) => [c, a.levels[c] === null ? null : Math.round(((a.levels[c] as number) / (a.max_levels[c] || 8)) * 8 * 10) / 10])) }));
  const radar = sum.criteria.map((c) => ({ criterion: `${c.criterion}`, name: s.criteria_names[c.criterion], mean: c.mean ?? 0, target: s.target_grade ? Math.min(8, Math.ceil((boundariesFor(s)[s.target_grade - 1] ?? 0) / crit.length)) : undefined }));
  const colors = ['#6366f1', '#ec4899', '#f59e0b', '#10b981'];
  if (!recorded.length) return <Empty compact icon={GraduationCap} title="No recorded results yet">Charts appear after you record your first assessment result.</Empty>;
  return (
    <div className="grid grid-cols-5 gap-4">
      <div className="col-span-3 h-[230px]">
        <div className="text-[12px] text-muted mb-1">Criterion levels over time</div>
        <ResponsiveContainer width="100%" height="92%">
          <LineChart data={trend} margin={{ left: -24, right: 8, top: 6 }}>
            <CartesianGrid stroke="rgb(var(--line))" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="date" fontSize={11} stroke="rgb(var(--subtle))" tickLine={false} axisLine={false} />
            <YAxis domain={[0, 8]} ticks={[0, 2, 4, 6, 8]} fontSize={11} stroke="rgb(var(--subtle))" tickLine={false} axisLine={false} />
            <Tooltip contentStyle={tooltipStyle} labelFormatter={(_, p: any) => p?.[0]?.payload?.title ?? ''} />
            <Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 11 }} />
            {crit.map((c, i) => <Line key={c} type="monotone" dataKey={c} stroke={colors[i]} strokeWidth={2} dot={{ r: 3 }} connectNulls />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="col-span-2 h-[230px]">
        <div className="text-[12px] text-muted mb-1">Average by criterion{s.target_grade ? ' vs. level needed per criterion for target' : ''}</div>
        <ResponsiveContainer width="100%" height="92%">
          <RadarChart data={radar} outerRadius="72%">
            <PolarGrid stroke="rgb(var(--line))" />
            <PolarAngleAxis dataKey="criterion" fontSize={12} stroke="rgb(var(--muted))" />
            <PolarRadiusAxis domain={[0, 8]} tick={false} axisLine={false} />
            {s.target_grade && <Radar dataKey="target" stroke="rgb(var(--subtle))" fill="none" strokeDasharray="4 3" />}
            <Radar dataKey="mean" stroke={s.color} fill={s.color} fillOpacity={0.25} />
            <Tooltip contentStyle={tooltipStyle} formatter={(v: any, n: any, p: any) => [v, n === 'mean' ? p.payload.name : 'Target pace']} />
          </RadarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function Simulator({ s, assessments }: { s: Subject; assessments: Assessment[] }) {
  const sum = summariseSubject(assessments, s, 'latest');
  const crit = activeCriteria(s);
  const b = boundariesFor(s);
  const [levels, setLevels] = useState<Record<string, number>>(() => Object.fromEntries(crit.map((c) => [c, sum.indicative[c] ?? 4])));
  const [target, setTarget] = useState(s.target_grade ?? 6);
  const total = crit.reduce((t, c) => t + (levels[c] ?? 0), 0);
  const grade = gradeFromTotal(total, b);
  const path = useMemo(() => pathToTarget(Object.fromEntries(crit.map((c) => [c, sum.indicative[c] ?? 0])) as any, crit, target, b), [sum.indicativeTotal, target]);
  const save = async () => {
    await db.create('assessments', { subject_id: s.id, title: `What-if: grade ${grade}`, date: new Date().toISOString().slice(0, 10), source: 'hypothetical', levels: { A: null, B: null, C: null, D: null, ...levels } as any });
  };
  return (
    <div>
      <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${crit.length}, 1fr) 140px` }}>
        {crit.map((c) => (
          <div key={c}>
            <div className="flex justify-between text-[12px] mb-1"><span className="font-semibold">Criterion {c}</span><span className="tabular font-semibold">{levels[c]}</span></div>
            <input type="range" min={0} max={8} value={levels[c]} onChange={(e) => setLevels({ ...levels, [c]: +e.target.value })} className="w-full accent-[rgb(var(--accent))]" aria-label={`Criterion ${c} hypothetical level`} />
            <div className="text-[11px] text-subtle truncate">{s.criteria_names[c]}{sum.indicative[c] !== undefined ? ` · now ${sum.indicative[c]}` : ''}</div>
          </div>
        ))}
        <div className="text-center">
          <div className="text-[12px] text-muted">Total {total}/{crit.length * 8}</div>
          <div className="text-[34px] font-semibold tabular leading-tight">{grade}</div>
          <div className="text-[11px] text-subtle">hypothetical</div>
        </div>
      </div>
      <div className="mt-4 rounded-xl bg-elev border border-line p-3 text-[12.5px] flex items-start gap-3">
        <FlaskConical size={16} className="text-accent shrink-0 mt-0.5" />
        <div className="flex-1">
          <div className="flex items-center gap-2 mb-1">
            <span>To reach grade</span>
            <select value={target} onChange={(e) => setTarget(+e.target.value)} className="bg-transparent font-semibold">{[7, 6, 5, 4, 3, 2, 1].map((g) => <option key={g}>{g}</option>)}</select>
            <span>you need a total of {path.needed}.</span>
          </div>
          {sum.indicativeTotal === null ? (
            <span className="text-muted">Record a result for every criterion to compare against your current levels.</span>
          ) : path.gap === 0 ? (
            <span className="text-ok">Your current indicative total ({path.current}) already reaches this grade.</span>
          ) : (
            <span className="text-muted">
              That is {path.gap} more level{path.gap === 1 ? '' : 's'} than your current {path.current}. One way: {crit.filter((c) => path.plan[c] !== (sum.indicative[c] ?? 0)).map((c) => `${c} ${sum.indicative[c] ?? 0}→${path.plan[c]}`).join(', ')} (raising weakest criteria first).
            </span>
          )}
        </div>
        <Button size="sm" variant="ghost" onClick={save} title="Saved as a hypothetical record; never counted in summaries">Save scenario</Button>
      </div>
    </div>
  );
}
export { Info };
