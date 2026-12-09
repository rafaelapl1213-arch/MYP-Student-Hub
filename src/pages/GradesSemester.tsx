import { useMemo, useState } from 'react';
import { GraduationCap, LayoutGrid, Rows3, Info, AlertTriangle, FileText, CalendarRange, ChevronRight } from 'lucide-react';
import { Badge, Button, Empty, Segmented, SubjectDot, cx } from '../components/ui';
import { useSettings, useSubjects, useTable, useSemester, useSemesterAssessments, saveSettings, useYear } from '../lib/store';
import { useNav } from '../lib/nav';
import { predictSubject, formatConversion, mypRow, type GradeDisplay, type SubjectPrediction } from '../../shared/grading';
import { verifySubject, verifyState, verificationApplies } from '../../shared/verify';
import { semesterTitle, reportSemesterId, yearSemesters, checkSemesterId } from '../../shared/semesters';
import { usableReport } from '../../shared/gpa';
import { CRITERIA, REPORT_TYPE_LABEL, type Report, type Subject } from '../../shared/schema';
import { GradesToVerify } from './GradesToVerify';
import { useGradeOptions } from './GradesHome';
import { StartSemesterWizard, UndoSemesterButton, canStartNextSemester } from '../components/SemesterWizard';

const DISPLAY: { value: GradeDisplay; label: string }[] = [{ value: 'myp', label: 'MYP' }, { value: 'mined', label: 'MINED' }, { value: 'usa', label: 'USA' }, { value: 'gpa', label: 'GPA' }, { value: 'raw', label: 'Raw' }];
type View = 'mean' | 'best' | 'worst';
const VIEW_LABEL: Record<View, string> = { mean: 'Average', best: 'Highest', worst: 'Lowest' };

interface Row {
  s: Subject;
  p: SubjectPrediction;
  /** Exact per-criterion means, always shown separately from the level used. */
  raw: { criterion: string; average: number | null; count: number }[];
  official: { grade: number | null; report: Report } | null;
  verify: 'recommended' | 'outdated' | null;
  evidence: number;
}

/**
 * Current Semester — "Semester 1 — Grade 10". Grades only from evidence of the active semester (Semester 2 starts
 * blank). The Average/Highest/Lowest selector is analytical: Highest and Lowest are hypothetical scenarios, the raw
 * average is always shown with its decimals, and criteria without evidence are never counted as zero. Cards and the
 * compact table use the same calculation.
 */
export function CurrentSemester() {
  const { active } = useSubjects();
  const { year, periods, semester } = useSemester();
  const { readOnly } = useYear();
  const assessments = useSemesterAssessments();
  const reports = useTable('reports');
  const checks = useTable('grade_checks');
  const settings = useSettings();
  const { table, opts, display } = useGradeOptions();
  const { navigate } = useNav();
  const view: View = settings.grading.semester_view ?? 'mean';
  const layout = settings.grading.semester_layout ?? 'cards';
  const [wizard, setWizard] = useState(false);
  const sems = year ? yearSemesters(periods, year.id) : [];
  const latestOfficial = useMemo(() => (semester ? reports.filter((r) => usableReport(r) && r.report_type !== 'exam' && reportSemesterId(r, periods) === semester.id).sort((a, b) => (a.issue_date ?? '').localeCompare(b.issue_date ?? '')).pop() ?? null : null), [reports, periods, semester]);
  const rows: Row[] = useMemo(() => active.map((s) => {
    const p = predictSubject(assessments, s, { ...opts, method: view }, table);
    const v = year && verificationApplies(year.programme) ? verifySubject(assessments, s, { ...opts, method: 'mean' }, table) : null;
    const check = v && year ? checks.find((c) => c.subject_id === s.id && (!semester || checkSemesterId(c, year, periods) === semester.id)) ?? null : null;
    const st = v ? verifyState(v, check) : null;
    const e = latestOfficial?.entries.find((x) => x.subject_id === s.id);
    return {
      s, p,
      raw: p.perCriterion.map((c) => ({ criterion: c.criterion, average: c.average, count: c.count })),
      official: e && latestOfficial ? { grade: e.myp_grade ?? e.ib_grade ?? null, report: latestOfficial } : null,
      verify: st === 'recommended' || st === 'outdated' ? st : null,
      evidence: assessments.filter((a) => a.subject_id === s.id && a.source === 'assessment').length,
    };
  }), [active, assessments, opts, view, table, year, checks, semester, periods, latestOfficial]);

  if (!active.length) return <Empty icon={GraduationCap} title="No subjects in this academic year" action={<Button onClick={() => navigate('subjects')}>Add subjects</Button>} />;
  const canStart = !readOnly && canStartNextSemester(year, sems, semester ? sems.indexOf(semester) : -1);
  return (
    <div className="space-y-3" data-testid="current-semester">
      <div className="flex items-end gap-3 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-[20px] font-semibold leading-tight" data-testid="semester-title">{semesterTitle(semester, year) || 'Current semester'}</h2>
          <div className="text-[12.5px] text-muted">{year?.name}{semester ? ` · since ${semester.start_date}` : ''}</div>
        </div>
        {canStart && <Button className="ml-auto" size="sm" icon={CalendarRange} onClick={() => setWizard(true)} data-testid="start-semester">Start {sems[1]?.name ?? 'Semester 2'}</Button>}
        {!readOnly && !canStart && <UndoSemesterButton className="ml-auto" />}
      </div>
      <GradesToVerify />
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 text-[12px] text-muted">View <Segmented size="sm" value={view} onChange={(v) => saveSettings({ grading: { semester_view: v } })} options={(['mean', 'best', 'worst'] as View[]).map((v) => ({ value: v, label: VIEW_LABEL[v] }))} /></div>
        <Segmented size="sm" value={display} onChange={(v) => saveSettings({ grading: { display: v } })} options={DISPLAY} />
        <div className="ml-auto"><Segmented size="sm" value={layout} onChange={(v) => saveSettings({ grading: { semester_layout: v } })} options={[{ value: 'cards', label: 'Criterion cards', icon: LayoutGrid }, { value: 'table', label: 'Compact table', icon: Rows3 }]} /></div>
      </div>
      {view === 'mean' && opts.method !== 'mean' && <div className="text-[12px] text-muted" data-testid="method-note">Showing the average per criterion (lower whole level). Your estimate setting elsewhere (Today, subject pages) is “{opts.method === 'latest' ? 'most recent' : opts.method === 'best' ? 'highest' : opts.method === 'manual' ? 'teacher-confirmed' : opts.method}” — change it under Conversion if you want them to match.</div>}
      {view !== 'mean' && <div className="rounded-lg border border-line bg-hover px-3 py-2 text-[12.5px] flex items-start gap-2" data-testid="hypothetical-note"><Info size={14} className="mt-0.5 shrink-0" /> <span><b>Hypothetical scenario:</b> every assessed criterion at its {view === 'best' ? 'highest' : 'lowest'} level this semester. This is for analysis only and is not your estimate or an official grade. The raw average is shown under each subject.</span></div>}
      {layout === 'table' ? <CompactTable rows={rows} display={display} view={view} navigate={navigate} officialLabel={latestOfficial ? REPORT_TYPE_LABEL[latestOfficial.report_type] : null} /> : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" data-testid="semester-cards">
          {rows.map((r) => <SemesterCard key={r.s.id} r={r} display={display} view={view} table={table} onOpen={() => navigate('subject', { id: r.s.id })} onVerify={() => document.querySelector('[data-testid="grades-to-verify"]')?.scrollIntoView({ behavior: 'smooth' })} />)}
        </div>
      )}
      <div className="text-[12px] text-subtle flex items-start gap-1.5"><Info size={13} className="mt-0.5 shrink-0" /> Estimates come from this semester’s summative evidence only and are converted with the column for the number of criteria that have evidence. They are not official grades; teachers decide final levels.</div>
      {wizard && <StartSemesterWizard onClose={() => setWizard(false)} />}
    </div>
  );
}

const fmtAvg = (v: number | null) => (v === null ? '–' : Number.isInteger(v) ? String(v) : v.toFixed(2));

function GradeBadge({ r, display }: { r: Row; display: GradeDisplay }) {
  const ok = r.p.conversion.status === 'ok';
  return <span title="Estimate" className={cx('min-w-[44px] h-11 px-2.5 rounded-2xl flex items-center justify-center font-semibold tabular text-[20px]', !ok ? 'bg-hover text-subtle text-[13px]' : r.s.target_grade && r.p.conversion.myp! < r.s.target_grade ? 'bg-warn/15 text-warn' : 'bg-ok/15 text-ok')}>{ok ? formatConversion(r.p.conversion, display) : '—'}</span>;
}

/** Large vertical card in the 1.0 style: criterion tiles A–D side by side, then total, estimate, target, warnings, official comparison. */
function SemesterCard({ r, display, view, table, onOpen, onVerify }: { r: Row; display: GradeDisplay; view: View; table: any; onOpen: () => void; onVerify: () => void }) {
  const { s, p } = r;
  const ok = p.conversion.status === 'ok';
  const offRow = r.official?.grade ? mypRow(r.official.grade, table) : null;
  return (
    <div className="card p-4 flex flex-col gap-3" data-subject={s.name}>
      <div className="flex items-center gap-3">
        <SubjectDot color={s.color} size={10} />
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-[15px] truncate">{s.name}{s.level ? ` ${s.level}` : ''}</div>
          <div className="text-[12px] text-muted">{view === 'mean' ? 'Estimate' : `Hypothetical · ${VIEW_LABEL[view].toLowerCase()}`}{s.target_grade ? ` · target ${s.target_grade}` : ''}</div>
        </div>
        <GradeBadge r={r} display={display} />
      </div>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.max(1, p.perCriterion.length)}, minmax(0, 1fr))` }}>
        {p.perCriterion.map((c) => (
          <div key={c.criterion} className="rounded-xl bg-elev border border-line px-2.5 py-2.5 text-center" data-criterion={c.criterion}>
            <div className="text-[11px] text-subtle font-semibold">{c.criterion}</div>
            <div className="text-[22px] font-semibold tabular leading-tight">{c.value ?? <span className="text-subtle">–</span>}<span className="text-[11px] text-subtle font-normal">/8</span></div>
            <div className="h-1.5 rounded-full bg-hover mt-1.5"><div className="h-full rounded-full bg-accent" style={{ width: `${(c.value ?? 0) * 12.5}%` }} /></div>
            <div className="text-[10.5px] text-subtle mt-1 tabular">{c.count ? `avg ${fmtAvg(c.average)} · ${c.count}` : 'not assessed'}</div>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2 text-[12.5px] flex-wrap">
        <span className="text-muted">Total</span><b className="tabular">{ok ? `${p.conversion.total}/${p.conversion.max}` : '—'}</b>
        {ok && <span className="text-muted">→ MYP <b className="text-ink">{p.conversion.myp}</b></span>}
        {r.official && <Badge tone="accent">Official ({REPORT_TYPE_LABEL[r.official.report.report_type]}): {display === 'myp' || display === 'raw' ? r.official.grade ?? '–' : display === 'gpa' ? offRow?.gpa ?? '–' : display === 'usa' ? offRow?.usa ?? '–' : offRow?.mined?.toFixed(1) ?? '–'}</Badge>}
      </div>
      {!ok && <div className="text-[12px] text-subtle">{p.conversion.message}</div>}
      {r.verify && view === 'mean' && <button className="text-left rounded-lg border border-amber-400/60 bg-amber-50/60 dark:bg-amber-400/5 px-2.5 py-1.5 text-[12px] flex items-center gap-1.5" onClick={onVerify}><AlertTriangle size={13} className="text-amber-600 dark:text-amber-400" />{r.verify === 'outdated' ? 'New evidence since your last check' : 'Teacher verification recommended'}</button>}
      <div className="mt-auto flex items-center gap-2 text-[12px]">
        <span className="text-muted">{r.evidence} result{r.evidence === 1 ? '' : 's'} this semester</span>
        <button className="ml-auto text-accent flex items-center gap-0.5" onClick={onOpen}><FileText size={13} /> Evidence <ChevronRight size={13} /></button>
      </div>
    </div>
  );
}

function CompactTable({ rows, display, view, navigate, officialLabel }: { rows: Row[]; display: GradeDisplay; view: View; navigate: (r: any, p?: any) => void; officialLabel: string | null }) {
  return (
    <div className="card overflow-x-auto" data-testid="semester-table">
      <table className="w-full text-[13px] min-w-[700px]">
        <thead>
          <tr className="text-left text-[12px] text-muted border-b border-line">
            <th className="py-2.5 px-4 font-medium">Subject</th>
            {CRITERIA.map((c) => <th key={c} className="font-medium text-center w-16">{c}</th>)}
            <th className="font-medium text-center">Total</th>
            <th className="font-medium text-center">{view === 'mean' ? 'Estimate' : 'Hypothetical'}</th>
            <th className="font-medium text-center">{officialLabel ?? 'Official'}</th>
            <th className="font-medium text-center">Target</th>
            <th className="font-medium px-3"></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const ok = r.p.conversion.status === 'ok';
            return (
              <tr key={r.s.id} className="border-b border-line/70 hover:bg-hover cursor-pointer" onClick={() => navigate('subject', { id: r.s.id })} data-subject={r.s.name}>
                <td className="py-2.5 px-4"><span className="flex items-center gap-2"><SubjectDot color={r.s.color} />{r.s.name}{r.s.level ? ` ${r.s.level}` : ''}</span></td>
                {CRITERIA.map((c) => {
                  const pc = r.p.perCriterion.find((x) => x.criterion === c);
                  return <td key={c} className="text-center tabular">{pc ? <span title={pc.count ? `Average ${fmtAvg(pc.average)} from ${pc.count}` : 'Not assessed'}>{pc.value ?? <span className="text-subtle">–</span>}{pc.average !== null && !Number.isInteger(pc.average) && <span className="text-[10.5px] text-subtle"> ({pc.average.toFixed(2)})</span>}</span> : <span className="text-subtle/50">·</span>}</td>;
                })}
                <td className="text-center tabular">{ok ? `${r.p.conversion.total}/${r.p.conversion.max}` : '—'}</td>
                <td className="text-center"><span className={cx('inline-flex min-w-[36px] h-7 px-2 rounded-lg items-center justify-center font-semibold tabular', ok ? (r.s.target_grade && r.p.conversion.myp! < r.s.target_grade ? 'bg-warn/15 text-warn' : 'bg-ok/15 text-ok') : 'bg-hover text-subtle')}>{ok ? formatConversion(r.p.conversion, display) : '—'}</span></td>
                <td className="text-center tabular font-semibold">{r.official?.grade ?? <span className="text-subtle font-normal">–</span>}</td>
                <td className="text-center text-muted">{r.s.target_grade ?? '–'}</td>
                <td className="px-3">{r.verify && view === 'mean' && <span title="Teacher verification recommended"><AlertTriangle size={14} className="text-amber-600 dark:text-amber-400" /></span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
