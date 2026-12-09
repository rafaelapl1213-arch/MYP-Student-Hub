import { useMemo, useState } from 'react';
import { Library, FileText, TrendingUp, TrendingDown, Upload } from 'lucide-react';
import { Badge, Button, Card, Empty, Segmented, cx } from '../components/ui';
import { useAllTable, useSettings, useYear } from '../lib/store';
import { useNav } from '../lib/nav';
import { countedAssessments, SCHOOL_MYP_TABLE, type MypRow } from '../../shared/grading';
import { visibleSemesters, reportSemesterId } from '../../shared/semesters';
import { reportPoints, annualGpa, CATEGORY_LABEL, type ReportPoint } from '../../shared/gpa';
import { annualComparison, semesterCell, type AnnualRow } from '../../shared/annual';
import { semesterAssessments } from '../../shared/semesters';
import { CRITERIA, PROGRAMME_LABEL, REPORT_TYPE_LABEL, type AcademicYear, type AcademicPeriod, type Report } from '../../shared/schema';
import { useGradeOptions } from './GradesHome';

const f2 = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toFixed(2));
const sgn = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : '±0');

/**
 * Academic Years inside Grades: one page per existing year (Grade 9, Grade 10…). An active year shows only Semester 1
 * until Semester 2 is started or its report is imported; then Semester 1 / Semester 2 / Annual comparison / Official
 * reports. Historical years show their imported reports only — criteria are never reconstructed from an overall grade.
 */
export function AcademicYearsGrades() {
  const { years, active } = useYear();
  const sorted = [...years].sort((a, b) => a.start_date.localeCompare(b.start_date));
  const [sel, setSel] = useState<string | null>(active?.id ?? sorted[sorted.length - 1]?.id ?? null);
  const { navigate } = useNav();
  const year = sorted.find((y) => y.id === sel) ?? null;
  if (!sorted.length) return <Empty icon={Library} title="No academic years yet" action={<Button onClick={() => navigate('years')}>Set up this academic year</Button>} />;
  return (
    <div className="space-y-4" data-testid="years-grades">
      <div className="flex items-center gap-2 flex-wrap">
        <Segmented size="sm" value={sel ?? ''} onChange={setSel} options={sorted.map((y) => ({ value: y.id, label: y.grade_level || y.name }))} />
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => navigate('years')}>Manage years</Button>
      </div>
      {year && <YearPage key={year.id} year={year} isActive={year.id === active?.id} />}
    </div>
  );
}

function YearPage({ year, isActive }: { year: AcademicYear; isActive: boolean }) {
  const periods = useAllTable('academic_periods').filter((p) => p.academic_year_id === year.id);
  const reports = useAllTable('reports');
  const years = useAllTable('academic_years');
  const subjects = useAllTable('subjects');
  const rawAssessments = useAllTable('assessments');
  const assignments = useAllTable('assignments');
  const settings = useSettings();
  const { table, opts } = useGradeOptions();
  const { navigate } = useNav();
  const assessments = useMemo(() => countedAssessments(rawAssessments.filter((a) => a.academic_year_id === year.id), assignments.filter((a) => a.academic_year_id === year.id)), [rawAssessments, assignments, year.id]);
  const credits = (id: string | null) => subjects.find((s) => s.id === id)?.credits ?? 1;
  const pts = useMemo(() => reportPoints(reports, years, credits, table), [reports, years, subjects, table]);
  const own = pts.filter((p) => p.report.academic_year_id === year.id);
  const sems = visibleSemesters(year, periods, reports);
  const annual = annualGpa(pts, year.id, settings.grading.annual_gpa_method);
  const yearReports = reports.filter((r) => r.academic_year_id === year.id);
  const historical = assessments.length === 0 && year.status === 'archived';
  const tabs = sems.length >= 2 ? [...sems.map((s) => ({ value: s.id, label: s.name })), { value: 'annual', label: 'Annual comparison' }, { value: 'reports', label: 'Official reports' }] : [...sems.map((s) => ({ value: s.id, label: s.name })), { value: 'reports', label: 'Official reports' }];
  const [tab, setTab] = useState<string>(sems.length >= 2 ? 'annual' : sems[0]?.id ?? 'reports');
  const yearSubjects = subjects.filter((s) => s.academic_year_id === year.id && !s.archived).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  return (
    <div className="space-y-4">
      <div className="card px-4 py-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
        <div><div className="text-[12px] text-muted">Year</div><div className="font-semibold">{year.name} {isActive && <Badge tone="accent">Current</Badge>}{year.status === 'archived' && <Badge tone="muted">Archived</Badge>}</div></div>
        <div><div className="text-[12px] text-muted">Programme</div>{year.grade_level} · {PROGRAMME_LABEL[year.programme]}</div>
        <div><div className="text-[12px] text-muted">Dates</div><span className="tabular">{year.start_date} → {year.end_date}</span></div>
        <div data-testid="year-annual-gpa"><div className="text-[12px] text-muted flex items-center gap-1">Annual GPA {annual.kind && <Badge tone={annual.kind === 'official' ? 'accent' : 'muted'}>{annual.kind === 'official' ? 'Official' : 'Estimate'}</Badge>}</div><div className="font-semibold tabular text-[18px] leading-tight">{f2(annual.value)}</div><div className="text-[11px] text-subtle">{annual.basis}</div></div>
      </div>
      {own.length > 1 && <MiniProgress pts={own} />}
      <Segmented size="sm" value={tab} onChange={setTab} options={tabs} />
      {tab === 'annual' && sems.length >= 2 && <AnnualView rows={annualComparison({ year, periods, subjects, assessments, reports, opts, table })} pts={own} annual={annual} s1={sems[0]} s2={sems[1]} onOpen={(id) => navigate('subject', { id })} />}
      {tab === 'reports' && <YearReports year={year} reports={yearReports} periods={periods} pts={own} />}
      {sems.find((s) => s.id === tab) && (
        <SemesterSection year={year} sem={sems.find((s) => s.id === tab)!} periods={periods} subjects={yearSubjects} assessments={assessments} reports={yearReports} pts={own} historical={historical} opts={opts} table={table} />
      )}
      {!sems.length && tab !== 'reports' && <Empty compact icon={Library} title="No semesters set up for this year" action={<Button size="sm" onClick={() => navigate('years')}>Set up semesters</Button>} />}
    </div>
  );
}

function MiniProgress({ pts }: { pts: ReportPoint[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[12px]" aria-label="Reports this year">
      {pts.filter((p) => p.category !== 'other').map((p, i) => (
        <span key={p.report.id} className="flex items-center gap-1.5">
          {i > 0 && <span className="text-subtle">→</span>}
          <span className="chip border border-line">{REPORT_TYPE_LABEL[p.report.report_type]} <b className="tabular">{p.category === 'exam' ? (p.average?.toFixed(2) ?? '—') + '/7' : f2(p.gpa)}</b></span>
        </span>
      ))}
    </div>
  );
}

function SemesterSection({ year, sem, periods, subjects, assessments, reports, pts, historical, opts, table }: { year: AcademicYear; sem: AcademicPeriod; periods: AcademicPeriod[]; subjects: any[]; assessments: any[]; reports: Report[]; pts: ReportPoint[]; historical: boolean; opts: any; table: MypRow[] }) {
  const rows = semesterAssessments(assessments, year, periods, sem.id);
  const semReports = reports.filter((r) => r.verified && !r.invalid && r.report_type !== 'exam' && reportSemesterId(r, periods) === sem.id).sort((a, b) => (a.issue_date ?? '').localeCompare(b.issue_date ?? ''));
  const final = semReports.filter((r) => r.report_type === 'semester1' || r.report_type === 'semester2').pop() ?? semReports[semReports.length - 1] ?? null;
  const finalPt = final ? pts.find((p) => p.report.id === final.id) : null;
  return (
    <Card title={<span>{sem.name} <span className="text-[12px] text-muted font-normal tabular">{sem.start_date} → {sem.end_date}</span> {sem.status === 'active' && <Badge tone="accent">Current</Badge>}</span>} action={finalPt ? <span className="text-[12.5px]">{REPORT_TYPE_LABEL[final!.report_type]} GPA <b className="tabular">{f2(finalPt.gpa)}</b></span> : null}>
      {historical && <div className="text-[12.5px] text-muted mb-2">Historical year: only imported report grades are shown. Criterion levels are not reconstructed from report grades.</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-[13px] min-w-[620px]" data-testid="semester-section">
          <thead><tr className="text-left text-[12px] text-muted border-b border-line"><th className="py-2 font-medium">Subject</th>{!historical && CRITERIA.map((c) => <th key={c} className="font-medium text-center w-10">{c}</th>)}{!historical && <th className="font-medium text-center">Estimate</th>}{semReports.map((r) => <th key={r.id} className="font-medium text-center">{REPORT_TYPE_LABEL[r.report_type]}</th>)}<th className="font-medium text-center">Target</th></tr></thead>
          <tbody>
            {subjects.map((s) => {
              const c = semesterCell(s, rows, null, year.programme, opts, table);
              return (
                <tr key={s.id} className="border-b border-line/70">
                  <td className="py-2">{s.name}</td>
                  {!historical && CRITERIA.map((k) => <td key={k} className="text-center tabular">{k in c.criteria ? c.criteria[k] ?? <span className="text-subtle">–</span> : <span className="text-subtle/50">·</span>}</td>)}
                  {!historical && <td className="text-center tabular font-semibold">{c.estimate ?? <span className="text-subtle font-normal">–</span>}</td>}
                  {semReports.map((r) => { const e = r.entries.find((x) => x.subject_id === s.id); return <td key={r.id} className="text-center tabular font-semibold">{e ? e.myp_grade ?? e.ib_grade ?? '–' : <span className="text-subtle font-normal">–</span>}</td>; })}
                  <td className="text-center text-muted">{s.target_grade ?? '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!semReports.length && <div className="text-[12px] text-subtle mt-2">No official report for {sem.name} yet. Estimates come from your own records.</div>}
    </Card>
  );
}

function AnnualView({ rows, pts, annual, s1, s2, onOpen }: { rows: AnnualRow[]; pts: ReportPoint[]; annual: ReturnType<typeof annualGpa>; s1: AcademicPeriod; s2: AcademicPeriod; onOpen: (id: string) => void }) {
  const g1 = pts.filter((p) => p.report.report_type === 'semester1').pop();
  const g2 = pts.filter((p) => p.report.report_type === 'semester2').pop();
  const delta = g1?.gpa != null && g2?.gpa != null ? Math.round((g2.gpa - g1.gpa) * 100) / 100 : null;
  const improved = rows.filter((r) => r.change !== null && r.change > 0);
  return (
    <div className="space-y-3" data-testid="annual-comparison">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="card px-4 py-3"><div className="text-[12px] text-muted">{s1.name} report GPA</div><div className="text-[22px] font-semibold tabular">{f2(g1?.gpa)}</div></div>
        <div className="card px-4 py-3"><div className="text-[12px] text-muted">{s2.name} report GPA</div><div className="text-[22px] font-semibold tabular">{f2(g2?.gpa)}</div></div>
        <div className="card px-4 py-3"><div className="text-[12px] text-muted flex items-center gap-1">Annual GPA {annual.kind && <Badge tone={annual.kind === 'official' ? 'accent' : 'muted'}>{annual.kind === 'official' ? 'Official' : 'Estimate'}</Badge>}</div><div className="text-[22px] font-semibold tabular">{f2(annual.value)}</div></div>
        <div className="card px-4 py-3"><div className="text-[12px] text-muted">Change</div><div className={cx('text-[22px] font-semibold tabular flex items-center gap-1', delta !== null && delta > 0 && 'text-ok', delta !== null && delta < 0 && 'text-warn')}>{delta !== null ? <>{delta > 0 ? <TrendingUp size={18} /> : delta < 0 ? <TrendingDown size={18} /> : null}{delta > 0 ? '+' : ''}{delta.toFixed(2)}</> : '—'}</div><div className="text-[11px] text-subtle">{improved.length} subject{improved.length === 1 ? '' : 's'} improved</div></div>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-[13px] min-w-[760px]">
          <thead><tr className="text-left text-[12px] text-muted border-b border-line"><th className="py-2.5 px-4 font-medium">Subject</th><th className="font-medium text-center">{s1.name}</th><th className="font-medium text-center">{s2.name}</th><th className="font-medium text-center">Change</th><th className="font-medium">Criteria (S1 → S2)</th><th className="font-medium">Still to work on</th><th className="font-medium text-center">Target</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.subject.id} className="border-b border-line/70" data-subject={r.subject.name}>
                <td className="py-2.5 px-4">{r.subject.name}</td>
                <td className="text-center tabular"><Cell c={r.s1} /></td>
                <td className="text-center tabular"><Cell c={r.s2} /></td>
                <td className={cx('text-center tabular font-semibold', r.change !== null && r.change > 0 && 'text-ok', r.change !== null && r.change < 0 && 'text-warn')} title={r.basis === 'estimate' ? 'Between estimates' : r.basis === 'official' ? 'Between official report grades' : 'Not comparable (missing grade or official vs estimate)'}>{r.change !== null ? sgn(r.change) : '—'}{r.basis === 'estimate' && <span className="text-[10.5px] text-subtle font-normal"> est.</span>}</td>
                <td className="text-[12px] tabular">{CRITERIA.filter((c) => c in r.criteriaChange).map((c) => <span key={c} className="mr-2 whitespace-nowrap">{c} {r.s1.criteria[c] ?? '–'}→{r.s2.criteria[c] ?? '–'}{r.criteriaChange[c] ? <span className={r.criteriaChange[c]! > 0 ? 'text-ok' : 'text-warn'}> ({sgn(r.criteriaChange[c]!)})</span> : ''}</span>)}</td>
                <td className="text-[12px]">{r.weaknesses.length ? r.weaknesses.map((c) => <Badge key={c} tone="warn">Criterion {c}</Badge>) : <span className="text-subtle">—</span>}{r.belowTarget && <Badge tone="muted">below target</Badge>}</td>
                <td className="text-center text-muted">{r.subject.target_grade ?? '–'}</td>
                <td className="px-2"><button className="text-accent text-[12px]" onClick={() => onOpen(r.subject.id)}>Evidence</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="text-[11.5px] text-subtle">Changes compare like with like: official report grades when both semesters have one, otherwise your estimates (marked “est.”). An official grade is never compared with an estimate, missing grades are never counted as 0, and no semester grades are averaged into an official annual grade.</div>
    </div>
  );
}

function Cell({ c }: { c: AnnualRow['s1'] }) {
  if (c.official !== null) return <span className="font-semibold" title="Official report grade">{c.official}</span>;
  if (c.estimate !== null) return <span className="text-muted" title="Estimate from your records">{c.estimate} <span className="text-[10.5px]">est.</span></span>;
  return <span className="text-subtle">–</span>;
}

function YearReports({ year, reports, periods, pts }: { year: AcademicYear; reports: Report[]; periods: AcademicPeriod[]; pts: ReportPoint[] }) {
  const { navigate } = useNav();
  const sorted = [...reports].sort((a, b) => (a.issue_date ?? '').localeCompare(b.issue_date ?? ''));
  if (!sorted.length) return <Empty compact icon={FileText} title="No reports for this year" action={<Button size="sm" icon={Upload} onClick={() => navigate('reports', { import: '1', year: year.id })}>Import a report</Button>} />;
  return (
    <div className="card divide-y divide-line" data-testid="year-reports">
      {sorted.map((r) => {
        const p = pts.find((x) => x.report.id === r.id);
        const sem = periods.find((x) => x.id === reportSemesterId(r, periods));
        return (
          <button key={r.id} className="w-full text-left flex items-center gap-3 px-4 py-2.5 hover:bg-hover text-[13px]" onClick={() => navigate('reports', { open: r.id })}>
            <FileText size={15} className="text-muted" />
            <span className="flex-1 min-w-0"><span className="font-medium">{REPORT_TYPE_LABEL[r.report_type]}</span> <span className="text-muted text-[12px]">{sem ? `· ${sem.name} ` : ''}{r.issue_date ? `· ${r.issue_date}` : ''}</span></span>
            {!r.verified && <Badge tone="warn">Not verified</Badge>}
            {r.invalid && <Badge tone="muted">Marked invalid</Badge>}
            {r.resource_id && <Badge tone="muted">Original</Badge>}
            <span className="text-[12px] text-muted">{p ? CATEGORY_LABEL[p.category] : ''}</span>
            <span className="tabular font-semibold w-14 text-right">{p ? (p.category === 'exam' ? '—' : f2(p.gpa)) : '—'}</span>
          </button>
        );
      })}
    </div>
  );
}
