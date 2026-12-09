import { useMemo, useState } from 'react';
import { TrendingUp, TrendingDown, Minus, Award, FileText, Info, Settings2 } from 'lucide-react';
import { Badge, Button, Card, Checkbox, Empty, Segmented, Select, cx } from '../components/ui';
import { useAllTable, useSettings, useSubjects, useYear, useSemester, saveSettings } from '../lib/store';
import { useNav } from '../lib/nav';
import { cumulativeGpa, SCHOOL_MYP_TABLE, type MypRow } from '../../shared/grading';
import { reportPoints, progressionPoints, latestOfficial, annualGpa, cumulativeFromYears, averageReportGpa, effortTier, EFFORT_LABEL, honourLevel, HONOUR_LABEL, CATEGORY_LABEL, entryGrade, type ReportPoint, type ReportCategory } from '../../shared/gpa';
import { semesterTitle } from '../../shared/semesters';
import { REPORT_TYPE_LABEL } from '../../shared/schema';

const f2 = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toFixed(2));
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(2)}`;

/**
 * GPA Overview — the landing page of Grades. Every number comes from imported, verified official reports (never an
 * invented value), and each kind of GPA keeps its own label: latest official, average report GPA, annual (official or
 * estimated), cumulative. Interim reports are checkpoints; exam reports are shown but never counted in a GPA.
 */
export function GpaOverview({ scenarios }: { scenarios: React.ReactNode }) {
  const reports = useAllTable('reports');
  const years = useAllTable('academic_years');
  const { everything } = useSubjects();
  const { year } = useYear();
  const { semester } = useSemester();
  const settings = useSettings();
  const g = settings.grading;
  const table = (g.myp_table as MypRow[] | null) ?? SCHOOL_MYP_TABLE;
  const { navigate } = useNav();
  const credits = (id: string | null) => everything.find((s) => s.id === id)?.credits ?? 1;
  const pts = useMemo(() => reportPoints(reports, years, credits, table), [reports, years, everything, table]);
  const prog = progressionPoints(pts);
  const latest = latestOfficial(pts);
  const latestEligible = [...prog].reverse().find((p) => p.category === 'semester' || p.category === 'annual') ?? null;
  const cumSubjects = cumulativeGpa(reports, years, credits, g.gpa_from_grade, table);
  const cumYears = cumulativeFromYears(pts, years, g.annual_gpa_method, g.gpa_from_grade);
  const cum = g.cumulative_method === 'years' ? { gpa: cumYears.gpa, estimated: cumYears.estimated, basis: `Mean of ${cumYears.years.length} annual GPA${cumYears.years.length === 1 ? '' : 's'}` } : { gpa: cumSubjects.gpa, estimated: false, basis: `${cumSubjects.reports.length} report${cumSubjects.reports.length === 1 ? '' : 's'}, one per year, subjects weighted by credits` };
  const avgReport = averageReportGpa(pts);
  const thisYear = year ? annualGpa(pts, year.id, g.annual_gpa_method) : null;
  const prevYear = year ? [...years].filter((y) => y.start_date < year.start_date).sort((a, b) => b.start_date.localeCompare(a.start_date))[0] ?? null : null;
  const prevAnnual = prevYear ? annualGpa(pts, prevYear.id, g.annual_gpa_method) : null;
  const tier = effortTier(latestEligible?.effort);
  const honour = honourLevel(latestEligible?.average);
  const [sel, setSel] = useState<string | null>(null);
  const selected = pts.find((p) => p.report.id === sel) ?? null;
  const estimateNote = !g.gpa_rules_confirmed;

  return (
    <div className="space-y-4" data-testid="gpa-overview">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Metric label="Cumulative GPA" value={f2(cum.gpa)} hint={cum.gpa === null ? 'Import and verify official reports' : cum.basis} tag={cum.gpa !== null && (cum.estimated || estimateNote) ? 'Estimate' : null} testid="metric-cumulative" />
        <Metric label="Latest official report" value={f2(latest?.gpa)} hint={latest ? `${latest.label}${latest.printedGpa !== null ? ` · printed ${latest.printedGpa}` : ''}` : 'No verified report yet'} testid="metric-latest" />
        <Metric label="Average subject grade" value={latest?.average !== null && latest?.average !== undefined ? `${latest.average.toFixed(2)}` : '—'} suffix="/ 7" hint={latest ? `${latest.label}${latest.complete ? '' : ' · some subjects without a grade (not counted as 0)'}` : 'From the latest official report'} testid="metric-average" />
        <Metric label="Now" value={semesterTitle(semester, year) || '—'} small hint={year ? (year.name.includes(year.start_date.slice(0, 4)) ? year.name : `${year.name} · ${year.start_date.slice(0, 4)}–${year.end_date.slice(0, 4)}`) : 'No academic year'} testid="metric-now" />
        <Metric label="Current year GPA" value={f2(thisYear?.value)} hint={thisYear?.basis ?? ''} tag={thisYear?.kind === 'estimated' ? 'Estimate' : thisYear?.kind === 'official' ? 'Official' : null} testid="metric-year" />
        <Metric label="Previous year GPA" value={f2(prevAnnual?.value)} hint={prevYear ? `${prevYear.name} · ${prevAnnual?.basis}` : 'No earlier year recorded'} tag={prevAnnual?.kind === 'estimated' ? 'Estimate' : prevAnnual?.kind === 'official' ? 'Official' : null} testid="metric-previous" />
        <Metric label="Change" value={latest?.deltaGpa !== null && latest?.deltaGpa !== undefined ? signed(latest.deltaGpa) : '—'} icon={latest?.deltaGpa ? (latest.deltaGpa > 0 ? TrendingUp : TrendingDown) : Minus} hint={latest?.deltaGpa !== null && latest?.deltaGpa !== undefined ? `GPA since the previous official report${latest.deltaAverage !== null ? ` · average ${signed(latest.deltaAverage)}` : ''}` : 'Needs two official reports'} tone={latest?.deltaGpa ? (latest.deltaGpa > 0 ? 'ok' : 'warn') : undefined} testid="metric-change" />
        <Metric label="Recognition" value={tier || honour ? [honour && HONOUR_LABEL[honour], tier && EFFORT_LABEL[tier]].filter(Boolean).join(' · ') : '—'} small icon={Award} hint={latestEligible ? `From ${latestEligible.label}. Honor Roll: academic average ≥ 6.0. Effort awards: average effort grade ${latestEligible.effort !== null ? latestEligible.effort.toFixed(2) : latestEligible.effortOffScale ? '(not on the 1–4 scale)' : '(no effort grades entered)'} / 4 — not the GPA.` : 'From your latest semester or annual report'} testid="metric-recognition" />
      </div>

      <Card title="Progression" icon={TrendingUp} action={<span className="text-[12px] text-muted">Average report GPA {f2(avgReport.gpa)}{avgReport.used.length ? ` over ${avgReport.used.length}` : ''}</span>}>
        {prog.length ? <ProgressChart pts={pts} selected={sel} onSelect={setSel} /> : <Empty compact icon={FileText} title="No official reports yet" action={<Button size="sm" onClick={() => navigate('reports', { import: '1' })}>Import a report</Button>}>The graph shows only real, verified reports — nothing is estimated here.</Empty>}
        {selected && <ReportDetail p={selected} onOpen={() => navigate('reports', { open: selected.report.id })} onClose={() => setSel(null)} />}
      </Card>

      {pts.length > 0 && (
        <Card title="History">
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-[13px] min-w-[560px]" data-testid="gpa-history">
              <thead><tr className="text-left text-[12px] text-muted border-b border-line"><th className="py-2 px-1 font-medium">Report</th><th className="font-medium">Type</th><th className="font-medium text-right">GPA</th><th className="font-medium text-right">Average /7</th><th className="font-medium text-right px-1">Change</th></tr></thead>
              <tbody>
                {[...pts].reverse().map((p) => (
                  <tr key={p.report.id} className={cx('border-b border-line/70 hover:bg-hover cursor-pointer', sel === p.report.id && 'bg-accent-soft')} onClick={() => setSel(p.report.id)}>
                    <td className="py-2 px-1">{p.label}</td>
                    <td><CategoryBadge c={p.category} /></td>
                    <td className="text-right tabular font-semibold">{p.category === 'exam' ? <span className="text-subtle font-normal">not counted</span> : f2(p.gpa)}</td>
                    <td className="text-right tabular">{p.average !== null ? p.average.toFixed(2) : '—'}</td>
                    <td className="text-right tabular px-1 text-muted">{p.deltaGpa !== null ? signed(p.deltaGpa) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {scenarios}
      <GpaMethods />
    </div>
  );
}

function Metric({ label, value, hint, tag, suffix, small, icon: Icon, tone, testid }: { label: string; value: string; hint?: string; tag?: string | null; suffix?: string; small?: boolean; icon?: any; tone?: 'ok' | 'warn'; testid?: string }) {
  return (
    <div className="card px-4 py-3 min-w-0" data-testid={testid}>
      <div className="flex items-center gap-1.5 text-[12px] text-muted">{label}{tag && <Badge tone={tag === 'Official' ? 'accent' : 'muted'}>{tag}</Badge>}</div>
      <div className={cx('font-semibold tabular leading-tight mt-0.5 flex items-center gap-1.5', small ? 'text-[15px]' : 'text-[24px]', tone === 'ok' && 'text-ok', tone === 'warn' && 'text-warn')}>
        {Icon && <Icon size={small ? 15 : 18} aria-hidden />}<span className="truncate">{value}</span>{suffix && value !== '—' && <span className="text-[12px] text-subtle font-normal">{suffix}</span>}
      </div>
      {hint && <div className="text-[11.5px] text-subtle mt-0.5 leading-snug">{hint}</div>}
    </div>
  );
}

function CategoryBadge({ c }: { c: ReportCategory }) {
  const short: Record<ReportCategory, string> = { interim: 'Interim', semester: 'Semester', annual: 'Annual', exam: 'Exam', other: 'Other' };
  return <Badge tone={c === 'semester' || c === 'annual' ? 'accent' : 'muted'}>{short[c]}</Badge>;
}

/** Marker shape per report kind, so the kind never depends on colour alone. */
function Marker({ c, x, y, active }: { c: ReportCategory; x: number; y: number; active: boolean }) {
  const r = active ? 7 : 5.5;
  const cls = cx('stroke-accent', c === 'interim' ? 'fill-panel' : 'fill-accent');
  const ring = { strokeWidth: 2, paintOrder: 'stroke' as const };
  if (c === 'annual') return <rect x={x - r} y={y - r} width={r * 2} height={r * 2} rx={2} className={cls} style={ring} />;
  if (c === 'exam') return <path d={`M${x} ${y - r - 1}L${x + r + 1} ${y}L${x} ${y + r + 1}L${x - r - 1} ${y}Z`} className="fill-panel stroke-muted" style={ring} />;
  return <circle cx={x} cy={y} r={r} className={cls} style={ring} />;
}

function ProgressChart({ pts, selected, onSelect }: { pts: ReportPoint[]; selected: string | null; onSelect: (id: string) => void }) {
  const [metric, setMetric] = useState<'gpa' | 'average'>('gpa');
  const [hover, setHover] = useState<string | null>(null);
  const shown = pts.filter((p) => (metric === 'gpa' ? p.category !== 'exam' && p.category !== 'other' && p.gpa !== null : p.category !== 'other' && p.average !== null));
  const W = 720, H = 230, L = 36, R = 16, T = 14, B = 46;
  const [lo, hi] = metric === 'gpa' ? [0, 4] : [1, 7];
  const ticks = metric === 'gpa' ? [0, 1, 2, 3, 4] : [1, 2, 3, 4, 5, 6, 7];
  const val = (p: ReportPoint) => (metric === 'gpa' ? p.gpa! : p.average!);
  const x = (i: number) => (shown.length <= 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (shown.length - 1));
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const line = shown.map((p, i) => ({ p, i })).filter(({ p }) => p.category !== 'exam');
  const path = line.map(({ p, i }, k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)} ${y(val(p)).toFixed(1)}`).join(' ');
  const hp = shown.find((p) => p.report.id === hover);
  const hi_ = hp ? shown.indexOf(hp) : -1;
  return (
    <div>
      <div className="flex items-center gap-3 flex-wrap mb-2">
        <Segmented size="sm" value={metric} onChange={setMetric} options={[{ value: 'gpa', label: 'GPA (0–4)' }, { value: 'average', label: 'Average grade (1–7)' }]} />
        <div className="flex items-center gap-3 text-[11.5px] text-muted ml-auto" aria-hidden>
          <Legend c="interim" label="Interim" /><Legend c="semester" label="Semester" /><Legend c="annual" label="Annual" />{metric === 'average' && <Legend c="exam" label="Exam (not in GPA)" />}
        </div>
      </div>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none" role="img" aria-label={`${metric === 'gpa' ? 'GPA' : 'Average grade'} by official report: ${shown.map((p) => `${p.label} ${val(p).toFixed(2)}`).join(', ')}`} data-testid="progress-chart">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="stroke-line" strokeWidth={1} />
              <text x={L - 8} y={y(t) + 4} textAnchor="end" className="fill-subtle text-[11px]">{t}</text>
            </g>
          ))}
          {path && <path d={path} fill="none" className="stroke-accent" strokeWidth={2} strokeLinejoin="round" />}
          {hi_ >= 0 && <line x1={x(hi_)} x2={x(hi_)} y1={T} y2={H - B} className="stroke-subtle" strokeDasharray="3 3" />}
          {shown.map((p, i) => (
            <g key={p.report.id} tabIndex={0} role="button" aria-label={`${p.label}: ${val(p).toFixed(2)}. Inspect report`} className="cursor-pointer outline-none" onClick={() => onSelect(p.report.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onSelect(p.report.id)} onMouseEnter={() => setHover(p.report.id)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(p.report.id)} onBlur={() => setHover(null)} data-point={p.label}>
              <rect x={x(i) - 16} y={T} width={32} height={H - T - B} fill="transparent" />
              <Marker c={p.category} x={x(i)} y={y(val(p))} active={selected === p.report.id || hover === p.report.id} />
              {(shown.length <= 8 || i === 0 || i === shown.length - 1 || selected === p.report.id) && (
                <text x={x(i)} y={H - B + 18} textAnchor="middle" className="fill-muted text-[10.5px]">{p.label.length > 22 ? p.label.slice(0, 21) + '…' : p.label}</text>
              )}
            </g>
          ))}
        </svg>
        {hp && (
          <div className="absolute pointer-events-none card px-2.5 py-1.5 text-[12px] shadow-pop whitespace-nowrap" style={{ left: `${(x(hi_) / W) * 100}%`, top: `${(y(val(hp)) / H) * 100}%`, transform: `translate(${hi_ > shown.length / 2 ? '-105%' : '8%'}, -110%)` }}>
            <div className="font-medium">{hp.label}</div>
            <div className="text-muted">{CATEGORY_LABEL[hp.category]}</div>
            <div className="tabular">GPA {hp.gpa !== null ? hp.gpa.toFixed(2) : 'not counted'} · average {hp.average?.toFixed(2) ?? '—'}</div>
          </div>
        )}
      </div>
      <div className="text-[11.5px] text-subtle flex items-start gap-1.5 mt-1"><Info size={12} className="mt-0.5 shrink-0" /> Only verified official reports are plotted. Interims are progress checkpoints; exam reports never enter a GPA, so nothing is counted twice. Select a point to inspect the report.</div>
    </div>
  );
}

function Legend({ c, label }: { c: ReportCategory; label: string }) {
  return <span className="flex items-center gap-1"><svg width="14" height="14" viewBox="0 0 14 14"><Marker c={c} x={7} y={7} active={false} /></svg>{label}</span>;
}

function ReportDetail({ p, onOpen, onClose }: { p: ReportPoint; onOpen: () => void; onClose: () => void }) {
  const prog = p.year?.programme ?? 'myp';
  return (
    <div className="mt-3 rounded-xl border border-line p-3" data-testid="report-detail">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="font-semibold">{p.label}</span><CategoryBadge c={p.category} />
        <span className="text-[12px] text-muted">{REPORT_TYPE_LABEL[p.report.report_type]}{p.report.issue_date ? ` · issued ${p.report.issue_date}` : ''}</span>
        <div className="ml-auto flex gap-1"><Button size="sm" icon={FileText} onClick={onOpen}>Open report</Button><Button size="sm" variant="ghost" onClick={onClose}>Close</Button></div>
      </div>
      <div className="text-[12.5px] mt-1.5 text-muted">Calculated GPA <b className="text-ink tabular">{p.gpa !== null ? p.gpa.toFixed(2) : p.category === 'exam' ? 'not counted (exam report)' : '—'}</b>{p.printedGpa !== null && <> · GPA printed on the report <b className="text-ink tabular">{p.printedGpa}</b></>} · average <b className="text-ink tabular">{p.average?.toFixed(2) ?? '—'}</b>/7</div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {p.report.entries.map((e) => <span key={e.id} className="chip border border-line text-[12px]">{e.subject_name} <b className="tabular">{entryGrade(e, prog) ?? '–'}</b></span>)}
      </div>
    </div>
  );
}

/** How GPA values are calculated. The school's annual/cumulative formula is not assumed: until the student confirms
 * the rules, derived values are labelled as estimates. */
function GpaMethods() {
  const g = useSettings().grading;
  const [open, setOpen] = useState(false);
  return (
    <Card title="How GPA is calculated" icon={Settings2} action={<Button size="sm" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Change'}</Button>}>
      <div className="text-[12.5px] text-muted space-y-1">
        <p>Report GPA: each subject grade converted with your school table, weighted by credits. Annual GPA: {g.annual_gpa_method === 'official_only' ? 'only from an end-of-year report' : 'the end-of-year report, otherwise an estimate from the mean of both semester reports'}. Cumulative: {g.cumulative_method === 'years' ? 'mean of annual GPAs' : 'credit-weighted subjects of one report per year'}, from Grade {g.gpa_from_grade}.</p>
        {!g.gpa_rules_confirmed && <p>Your school’s exact rule is not confirmed, so derived GPAs are labelled as estimates.</p>}
      </div>
      {open && (
        <div className="grid sm:grid-cols-2 gap-3 mt-3 text-[13px]" data-testid="gpa-methods">
          <label className="block"><span className="label">Annual GPA</span><Select value={g.annual_gpa_method} onChange={(e) => saveSettings({ grading: { annual_gpa_method: e.target.value } })}><option value="mean_semesters">Official report, else mean of semester reports (estimate)</option><option value="official_only">Official end-of-year report only</option></Select></label>
          <label className="block"><span className="label">Cumulative GPA</span><Select value={g.cumulative_method} onChange={(e) => saveSettings({ grading: { cumulative_method: e.target.value } })}><option value="subjects">Credit-weighted subjects, one report per year</option><option value="years">Mean of annual GPAs</option></Select></label>
          <label className="block"><span className="label">Count from grade</span><Select value={String(g.gpa_from_grade)} onChange={(e) => saveSettings({ grading: { gpa_from_grade: +e.target.value } })}>{[6, 7, 8, 9, 10, 11, 12].map((n) => <option key={n} value={n}>Grade {n}</option>)}</Select></label>
          <div className="self-end pb-1"><Checkbox checked={g.gpa_rules_confirmed} onChange={(v) => saveSettings({ grading: { gpa_rules_confirmed: v } })} label="My school confirmed these rules" /></div>
        </div>
      )}
    </Card>
  );
}
