import { useMemo, useState, lazy, Suspense } from 'react';
import { AskAi } from '../components/AskAi';
import { Camera, Plus, GraduationCap, Table2, ListChecks, Calculator, BarChart3, AlertTriangle, Check, Info, Library } from 'lucide-react';
import { Button, Card, Empty, PageHeader, Segmented, Select, SubjectDot, cx, Badge, Checkbox, useDialogs, Input } from '../components/ui';
import { useQuickAdd } from '../components/QuickAdd';
import { useEditors } from '../components/editors';
import { useNav } from '../lib/nav';
import { useSettings, useSubjects, useTable, useYear, saveSettings, useCountedAssessments, useSemester, useSemesterAssessments } from '../lib/store';
import { api, db } from '../lib/api';
import { predictSubject, convertLevels, formatConversion, SCHOOL_MYP_TABLE, SCHOOL_IB_TABLE, validateTable, weightedGpa, cumulativeGpa, reportGpa, mypRow, type MypRow, type GradeDisplay } from '../../shared/grading';
import { periodScope, suggestPeriod } from '../../shared/periods';
import { CRITERIA, CLASSIFICATION_LABEL, REPORT_TYPE_LABEL, type Assessment } from '../../shared/schema';
import { fmtDay } from '../lib/format';

import { GpaOverview } from './GradesOverview';
import { CurrentSemester } from './GradesSemester';
import { AcademicYearsGrades } from './GradesYears';
import { GradeImport } from '../components/GradeImport';
const Analytics = lazy(() => import('./Analytics').then((m) => ({ default: m.Analytics })));
const DISPLAY: { value: GradeDisplay; label: string }[] = [{ value: 'myp', label: 'MYP' }, { value: 'mined', label: 'MINED' }, { value: 'usa', label: 'USA' }, { value: 'gpa', label: 'GPA' }, { value: 'raw', label: 'Raw' }];

export function useGradeOptions() {
  const s = useSettings();
  return { table: (s.grading.myp_table as MypRow[] | null) ?? SCHOOL_MYP_TABLE, opts: { method: s.grading.prediction, includeUnclassified: s.grading.include_unclassified, includeFormativeSupport: s.grading.include_formative_support }, display: s.grading.display as GradeDisplay };
}

export function GradesHome() {
  const { route, navigate } = useNav();
  // 2.2.0: three areas (GPA Overview is the landing page). Old links to 'overview' open the Current Semester.
  const raw = route.params.tab ?? 'gpa';
  const tab = raw === 'overview' ? 'semester' : raw;
  const quick = useQuickAdd();
  const assessments = useCountedAssessments();
  const review = assessments.filter((a) => a.source === 'assessment' && (a.classification === 'unclassified' || !a.period_id)).length;
  const { readOnly } = useYear();
  const [importing, setImporting] = useState(false);
  if (importing) return <GradeImport onDone={() => setImporting(false)} />;
  const more = [
    { value: 'records', label: 'All records', icon: ListChecks },
    { value: 'review', label: `Needs review${review ? ' · ' + review : ''}`, icon: AlertTriangle },
    { value: 'conversion', label: 'Conversion', icon: Table2 },
    { value: 'analytics', label: 'Analytics', icon: BarChart3 },
  ];
  return (
    <div>
      <PageHeader title="Grades" subtitle="Official report grades and your own estimates, kept apart. Estimates are not official grades." actions={<><AskAi prompt="Looking at my indicative grades, which subject needs the most attention and why?" ctx={['grades']} />{!readOnly && <Button icon={Camera} onClick={() => setImporting(true)}>Import from screenshot</Button>}<Button icon={Plus} onClick={() => quick.open('grade')}>Enter grade</Button></>} />
      <div className="mb-4 flex items-center gap-2 flex-wrap">
        <div className="overflow-x-auto"><Segmented value={['gpa', 'semester', 'years'].includes(tab) ? tab : ('' as string)} onChange={(t) => navigate('grades', { tab: t })} options={[
          { value: 'gpa', label: 'GPA Overview', icon: Calculator },
          { value: 'semester', label: 'Current Semester', icon: GraduationCap },
          { value: 'years', label: 'Academic Years', icon: Library },
        ]} /></div>
        <div className="ml-auto overflow-x-auto" aria-label="More grade tools"><Segmented size="sm" value={tab} onChange={(t) => navigate('grades', { tab: t })} options={more} /></div>
      </div>
      {tab === 'gpa' && <GpaOverview scenarios={<Gpa />} />}
      {tab === 'semester' && <CurrentSemester />}
      {tab === 'years' && <AcademicYearsGrades />}
      {tab === 'records' && <Records />}
      {tab === 'review' && <Review />}
      {tab === 'conversion' && <Conversion />}
      {tab === 'analytics' && <Suspense fallback={<div className="text-muted text-[13px]">Loading charts…</div>}><Analytics /></Suspense>}
    </div>
  );
}

function Records() {
  const assessments = useCountedAssessments();
  const periods = useTable('academic_periods');
  const { get, active } = useSubjects();
  const { table, display } = useGradeOptions();
  const ed = useEditors();
  const [f, setF] = useState({ subject: '', cls: '', period: '' });
  const rows = assessments
    .filter((a) => (!f.subject || a.subject_id === f.subject) && (!f.cls || a.classification === f.cls || (f.cls === 'estimates' && a.source !== 'assessment')) && (!f.period || (f.period === 'none' ? !a.period_id : periodScope(periods, f.period).has(a.period_id ?? ''))))
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div className="space-y-3">
      <div className="flex gap-2 flex-wrap">
        <Select className="!w-48 !h-8" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} aria-label="Subject"><option value="">All subjects</option>{active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
        <Select className="!w-48 !h-8" value={f.cls} onChange={(e) => setF({ ...f, cls: e.target.value })} aria-label="Classification"><option value="">All classifications</option><option value="summative">Summative</option><option value="formative">Formative</option><option value="unclassified">Unclassified</option><option value="estimates">Estimates / teacher / what-if</option></Select>
        <Select className="!w-48 !h-8" value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} aria-label="Period"><option value="">All periods</option><option value="none">Unassigned</option>{periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
      </div>
      {rows.length ? (
        <div className="card overflow-x-auto">
          <table className="w-full text-[13px] min-w-[720px]">
            <thead><tr className="text-left text-[12px] text-muted border-b border-line"><th className="py-2 px-4 font-medium">Date</th><th className="font-medium">Subject</th><th className="font-medium">Assessment</th><th className="font-medium">Type</th><th className="font-medium">Period</th>{CRITERIA.map((c) => <th key={c} className="font-medium text-center w-9">{c}</th>)}<th className="font-medium text-center">Result</th></tr></thead>
            <tbody>
              {rows.map((a) => {
                const c = convertLevels(a.levels, table);
                return (
                  <tr key={a.id} className="border-b border-line/70 hover:bg-hover cursor-pointer" onClick={() => ed.open({ kind: 'assessment', initial: a })}>
                    <td className="py-2 px-4 text-muted whitespace-nowrap">{fmtDay(a.date)}</td>
                    <td><span className="flex items-center gap-1.5"><SubjectDot color={get(a.subject_id)?.color} />{get(a.subject_id)?.name}</span></td>
                    <td className="max-w-[200px] truncate">{a.title}</td>
                    <td>{a.source !== 'assessment' ? <Badge tone="muted">{a.source === 'estimate' ? 'Estimate' : a.source === 'teacher_confirmed' ? 'Teacher' : 'What-if'}</Badge> : <Badge tone={a.classification === 'summative' ? 'danger' : a.classification === 'formative' ? 'warn' : 'muted'}>{CLASSIFICATION_LABEL[a.classification]}{a.supporting_evidence ? ' · support' : ''}</Badge>}</td>
                    <td className="text-muted text-[12px]">{periods.find((p) => p.id === a.period_id)?.name ?? '—'}</td>
                    {CRITERIA.map((cr) => <td key={cr} className="text-center tabular">{a.levels[cr] ?? <span className="text-subtle">–</span>}</td>)}
                    <td className="text-center font-semibold tabular">{formatConversion(c, display)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty icon={ListChecks} title="No grade records match" />
      )}
    </div>
  );
}

function Review() {
  const assessments = useCountedAssessments();
  const tasks = useTable('assignments');
  const periods = useTable('academic_periods');
  const { get } = useSubjects();
  const { readOnly } = useYear();
  const { toast } = useDialogs();
  const { navigate } = useNav();
  const items = [
    ...assessments.filter((a) => a.source === 'assessment' && (a.classification === 'unclassified' || !a.period_id)).map((a) => ({ t: 'assessments' as const, id: a.id, title: a.title, date: a.date, subject_id: a.subject_id, classification: a.classification, period_id: a.period_id })),
    ...tasks.filter((a) => !a.archived && !a.converted_to && a.item_type !== 'task' && (a.classification === 'unclassified')).map((a) => ({ t: 'assignments' as const, id: a.id, title: a.title, date: a.due_date ?? '', subject_id: a.subject_id, classification: a.classification, period_id: a.period_id })),
  ];
  const [sel, setSel] = useState<Set<string>>(new Set());
  const key = (x: { t: string; id: string }) => x.t + ':' + x.id;
  const apply = async (patch: Record<string, unknown>, perItem?: (x: (typeof items)[number]) => Record<string, unknown> | null) => {
    let n = 0;
    for (const t of ['assessments', 'assignments'] as const) {
      const chosen = items.filter((x) => x.t === t && sel.has(key(x)));
      for (const x of chosen) {
        const p = perItem ? perItem(x) : patch;
        if (!p) continue;
        await db.update(t, x.id, p);
        n++;
      }
    }
    setSel(new Set());
    toast(`Updated ${n} record${n === 1 ? '' : 's'}`);
  };
  if (!items.length) return <Empty icon={Check} title="Nothing to review">Every record has a classification and a period.</Empty>;
  return (
    <div className="space-y-3">
      <div className="text-[13px] text-muted">These records have no academic classification and/or no period yet. Version 1 did not record that, so nothing was guessed. Select records and assign in bulk.{!periods.length && <> You have no periods yet — <button className="underline" onClick={() => navigate('years')}>set up interims and semesters</button>.</>}</div>
      <div className="flex gap-2 flex-wrap items-center sticky top-0 bg-bg/90 backdrop-blur py-2 z-10">
        <Checkbox checked={sel.size === items.length} onChange={(v) => setSel(v ? new Set(items.map(key)) : new Set())} label={`${sel.size} selected`} />
        <Button size="sm" disabled={!sel.size || readOnly} onClick={() => apply({ classification: 'summative' })}>Mark summative</Button>
        <Button size="sm" disabled={!sel.size || readOnly} onClick={() => apply({ classification: 'formative' })}>Mark formative</Button>
        <Button size="sm" disabled={!sel.size || readOnly} onClick={() => apply({}, (x) => (x.t === 'assignments' ? { classification: 'learning' } : null))}>Learning experience</Button>
        <Select className="!w-48 !h-7 text-[12.5px]" disabled={!sel.size || readOnly} value="" onChange={(e) => e.target.value && apply({ period_id: e.target.value })} aria-label="Assign period"><option value="">Assign period…</option>{periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
        <Button size="sm" variant="soft" disabled={!sel.size || !periods.length || readOnly} onClick={() => apply({}, (x) => { const s = suggestPeriod(periods, x.date); return s && !x.period_id ? { period_id: s.id } : null; })}>Use suggested periods</Button>
      </div>
      <div className="card divide-y divide-line">
        {items.map((x) => {
          const s = suggestPeriod(periods, x.date);
          return (
            <label key={key(x)} className="flex items-center gap-3 px-4 py-2.5 cursor-pointer hover:bg-hover">
              <Checkbox checked={sel.has(key(x))} onChange={(v) => setSel((cur) => { const n = new Set(cur); v ? n.add(key(x)) : n.delete(key(x)); return n; })} />
              <SubjectDot color={get(x.subject_id)?.color} />
              <span className="flex-1 min-w-0"><span className="text-[13.5px]">{x.title}</span> <span className="text-[12px] text-subtle">{x.t === 'assessments' ? 'grade' : 'task'} · {x.date || 'no date'}</span></span>
              {x.classification === 'unclassified' ? <Badge tone="warn">Unclassified</Badge> : <Badge tone="muted">{CLASSIFICATION_LABEL[x.classification]}</Badge>}
              <span className="text-[12px] w-48 text-right text-muted">{x.period_id ? periods.find((p) => p.id === x.period_id)?.name : s ? `No period (suggested: ${s.name})` : 'No period'}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

/** Estimates and what-if scenarios for the current semester (official GPAs live in the overview above). */
function Gpa() {
  const { active } = useSubjects();
  const assessments = useSemesterAssessments();
  const { semester } = useSemester();
  const settings = useSettings();
  const { table, opts } = useGradeOptions();
  const est = weightedGpa(active.map((s) => {
    const p = predictSubject(assessments, s, opts, table);
    return { subject_id: s.id, subject_name: s.name, gpa: p.conversion.status === 'ok' ? p.conversion.gpa : null, credits: s.credits };
  }));
  const [what, setWhat] = useState<Record<string, number>>({});
  const scenario = weightedGpa(active.map((s) => {
    const p = predictSubject(assessments, s, opts, table);
    const g = what[s.id] ?? (p.conversion.status === 'ok' ? p.conversion.myp! : null);
    return { subject_id: s.id, subject_name: s.name, gpa: g ? mypRow(g, table)?.gpa ?? null : null, credits: s.credits };
  }));
  if (!active.length) return null;
  return (
    <Card title={`Estimate and scenarios · ${semester?.name ?? 'this year'}`} data-testid="gpa-scenarios">
      <div className="grid sm:grid-cols-3 gap-4 mb-3">
        <div><div className="text-[12px] text-muted">Estimated GPA from your records <Badge tone="muted">Estimate</Badge></div><div className="text-[26px] font-semibold tabular">{est.gpa?.toFixed(2) ?? '–'}</div>{est.excluded.length > 0 && <div className="text-[11.5px] text-subtle">Not included (no estimate yet): {est.excluded.join(', ')}</div>}</div>
        <div><div className="text-[12px] text-muted">Scenario GPA (nothing is saved)</div><div className="text-[26px] font-semibold tabular">{scenario.gpa?.toFixed(2) ?? '–'}</div></div>
        <div className="text-[12.5px]"><div className="text-[12px] text-muted">GPA target</div><Input className="!w-24 !h-8 mt-1" type="number" min={0} max={4} step={0.1} value={settings.grading.gpa_target ?? ''} onChange={(e) => saveSettings({ grading: { gpa_target: e.target.value === '' ? null : Math.max(0, Math.min(4, +e.target.value)) } })} aria-label="GPA target" /></div>
      </div>
      <div className="text-[12.5px] text-muted mb-2">Try different subject grades to see the effect on the estimate.</div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {active.map((s) => {
          const p = predictSubject(assessments, s, opts, table);
          return (
            <label key={s.id} className="flex items-center gap-2 text-[12.5px] border border-line rounded-lg px-2.5 py-1.5">
              <SubjectDot color={s.color} /><span className="flex-1 truncate">{s.name}</span>
              <select className="bg-transparent font-semibold" value={what[s.id] ?? (p.conversion.myp ?? '')} onChange={(e) => setWhat({ ...what, [s.id]: +e.target.value })}>
                <option value="">–</option>{[7, 6, 5, 4, 3, 2, 1].map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>
          );
        })}
      </div>
    </Card>
  );
}

function Conversion() {
  const settings = useSettings();
  const { table } = useGradeOptions();
  const [edit, setEdit] = useState<MypRow[] | null>(null);
  const { toast, confirm } = useDialogs();
  const errors = edit ? validateTable(edit) : [];
  const cols = ['Four criteria (32)', 'Three criteria (24)', 'Two criteria (16)', 'One criterion (8)'];
  return (
    <div className="space-y-4">
      <Card title="How estimates are calculated">
        <div className="grid sm:grid-cols-2 gap-4 text-[13px]">
          <label className="block"><span className="label">Level per criterion</span>
            <Select value={settings.grading.prediction} onChange={(e) => saveSettings({ grading: { prediction: e.target.value } })}>
              <option value="latest">Most recent summative evidence</option><option value="mean">Average of summative evidence (rounded)</option><option value="best">Highest summative evidence</option><option value="manual">Teacher-confirmed levels only</option>
            </Select>
          </label>
          <label className="block"><span className="label">Default grade display</span>
            <Select value={settings.grading.display} onChange={(e) => saveSettings({ grading: { display: e.target.value } })}>{DISPLAY.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</Select>
          </label>
          <div className="sm:col-span-2 space-y-2">
            <Checkbox checked={settings.grading.include_unclassified} onChange={(v) => saveSettings({ grading: { include_unclassified: v } })} label="Count unclassified (migrated) results until I review them" />
            <Checkbox checked={settings.grading.include_formative_support} onChange={(v) => saveSettings({ grading: { include_formative_support: v } })} label="School rule: formative results marked “supporting evidence” may fill criteria with no summative evidence (never replace a summative result)" />
          </div>
        </div>
        <div className="text-[12px] text-subtle mt-3">None of these is an official calculation: MYP final achievement levels are a teacher’s best-fit judgement. No weighting for end-of-year exams is applied unless your school gives you one.</div>
      </Card>
      <Card title="School MYP conversion table" action={edit ? <div className="flex gap-2"><Button size="sm" onClick={() => setEdit(null)}>Cancel</Button><Button size="sm" variant="primary" disabled={!!errors.length} onClick={async () => { await saveSettings({ grading: { myp_table: edit } }); setEdit(null); toast('Conversion table saved'); }}>Save table</Button></div> : <div className="flex gap-2">{settings.grading.myp_table && <Button size="sm" variant="ghost" onClick={async () => (await confirm({ title: 'Restore the school table?', message: 'Your edits will be replaced by the table from the school document.' })) && saveSettings({ grading: { myp_table: null } })}>Restore original</Button>}<Button size="sm" onClick={() => setEdit(JSON.parse(JSON.stringify(table)))}>Edit</Button></div>}>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] min-w-[640px] text-center">
            <thead><tr className="text-[12px] text-muted border-b border-line"><th className="py-2">MYP</th><th>MINED</th>{cols.map((c) => <th key={c}>{c}</th>)}<th>USA</th><th>GPA</th></tr></thead>
            <tbody>
              {(edit ?? table).map((r, i) => (
                <tr key={r.myp} className="border-b border-line/70">
                  <td className="py-1.5 font-semibold">{r.myp}</td><td className="tabular">{r.mined.toFixed(1)}</td>
                  {r.ranges.map(([lo, hi], c) => (
                    <td key={c} className="tabular">{edit ? <span className="inline-flex gap-1"><input className="input !h-7 !w-12 !px-1 text-center" type="number" value={lo} onChange={(e) => { const n = JSON.parse(JSON.stringify(edit)); n[i].ranges[c][0] = +e.target.value; setEdit(n); }} aria-label={`Grade ${r.myp} ${cols[c]} from`} />–<input className="input !h-7 !w-12 !px-1 text-center" type="number" value={hi} onChange={(e) => { const n = JSON.parse(JSON.stringify(edit)); n[i].ranges[c][1] = +e.target.value; setEdit(n); }} aria-label={`Grade ${r.myp} ${cols[c]} to`} /></span> : lo === hi ? lo : `${lo}–${hi}`}</td>
                  ))}
                  <td>{r.usa}</td><td className="tabular">{r.gpa}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {errors.length > 0 && <div className="text-[12.5px] text-danger mt-2">{errors.slice(0, 4).join(' · ')}</div>}
        <div className="text-[12px] text-subtle mt-2">A total of 0 is not defined by the school table, so it is shown as “rule needed” rather than converted. Missing criteria are never treated as 0.{settings.grading.myp_table && ' You are using an edited table.'}</div>
      </Card>
      <Card title="School IBDP reporting conversion">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] text-center min-w-[480px]">
            <thead><tr className="text-[12px] text-muted border-b border-line"><th className="py-2">IB (school-reported)</th><th>MINED</th><th>MINED average</th><th>USA</th><th>GPA</th></tr></thead>
            <tbody>{SCHOOL_IB_TABLE.map((r) => <tr key={r.ib} className="border-b border-line/70"><td className="py-1.5 font-semibold">{r.ib}</td><td>{r.mined.toFixed(1)}</td><td className="tabular">{(r.minHundredths / 100).toFixed(2)}{r.minHundredths !== r.maxHundredths ? `–${(r.maxHundredths / 100).toFixed(2)}` : ''}</td><td>{r.usa}</td><td>{r.gpa}</td></tr>)}</tbody>
          </table>
        </div>
        <div className="text-[12px] text-subtle mt-2">Half points are school reporting equivalents. Official IB Diploma subject grades are whole numbers 1–7. Averages are compared exactly (9.499 stays in 9.00–9.49) — no rounding across a boundary.</div>
      </Card>
    </div>
  );
}
export { api };
