import { useMemo, useRef, useState } from 'react';
import { AskAi } from '../components/AskAi';
import { Upload, FileText, Trash2, Check, AlertTriangle, ArrowUp, ArrowDown, Minus, Loader2, Eye, Plus, GitCompare, ClipboardCheck, Ban, RotateCcw } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Button, Card, Empty, Field, Input, Modal, PageHeader, Select, SubjectDot, cx, useDialogs, Badge, Checkbox, Textarea, Segmented } from '../components/ui';
import { useNav } from '../lib/nav';
import { useAllTable, useNow, useSettings, useSubjects, useTable, useYear } from '../lib/store';
import { api, db } from '../lib/api';
import { compareReport, compareReports, mypRow, reportGpa, duplicateReport, reportDiff, type SubjectComparison } from '../../shared/grading';
import { matchSubject } from '../../shared/import/parse';
import { suggestPeriod } from '../../shared/periods';
import { REPORT_TYPES, REPORT_TYPE_LABEL, EXAM_ENTRY_DEFAULTS, type Report, type ReportEntry } from '../../shared/schema';
import { importReport, b64ToBytes } from '../lib/docimport';
import { useGradeOptions } from './GradesHome';
import { uid } from '../../shared/dates';
import { ExamReportImport } from '../components/ExamReportImport';
import { reportSemesterId, yearSemesters } from '../../shared/semesters';
import { REPORT_CATEGORY } from '../../shared/gpa';

export function Reports() {
  const reports = useAllTable('reports');
  const years = useAllTable('academic_years');
  const { year, readOnly } = useYear();
  const { route } = useNav();
  const [importing, setImporting] = useState<false | string>(route.params.import === '1' ? route.params.year ?? year?.id ?? '' : false);
  const [open, setOpen] = useState<Report | null>(() => reports.find((r) => r.id === route.params.open) ?? null);
  const [compare, setCompare] = useState(false);
  const [examImport, setExamImport] = useState<string | null>(route.params.examReport === '1' ? year?.id ?? '' : null);
  const periods = useAllTable('academic_periods');
  const sorted = [...reports].sort((a, b) => (b.issue_date ?? b.created_at).localeCompare(a.issue_date ?? a.created_at));
  if (examImport !== null) return <ExamReportImport yearId={examImport || year?.id || null} onDone={(r) => (setExamImport(null), r && setOpen(r))} />;
  if (importing !== false) return <ImportReport yearId={importing || year?.id || null} onDone={(r) => (setImporting(false), r && setOpen(r))} onExam={(y) => (setImporting(false), setExamImport(y ?? ''))} />;
  if (open) {
    const cur = reports.find((r) => r.id === open.id) ?? open;
    return <ReportDetail report={cur} onBack={() => setOpen(null)} />;
  }
  // Organised by academic year, then semester: Interim 1, Semester 1, Interim 2, Semester 2, exams, annual.
  const ORDER: Record<Report['report_type'], number> = { interim1: 0, semester1: 1, interim2: 2, semester2: 3, exam: 4, end_of_year: 5, transcript: 6, custom: 7 };
  const groups = [...years].sort((a, b) => b.start_date.localeCompare(a.start_date)).map((y) => {
    const yr = reports.filter((r) => r.academic_year_id === y.id);
    const yp = periods.filter((p) => p.academic_year_id === y.id);
    const sems = yearSemesters(yp, y.id);
    const bySem = sems.map((s) => ({ key: s.id, label: s.name, list: yr.filter((r) => reportSemesterId(r, yp) === s.id && REPORT_CATEGORY[r.report_type] !== 'annual') }));
    const rest = yr.filter((r) => !bySem.some((g) => g.list.includes(r)));
    const sections = [...bySem, { key: 'year', label: rest.some((r) => REPORT_CATEGORY[r.report_type] === 'annual') ? 'Annual and other reports' : 'Other reports', list: rest }].filter((g) => g.list.length).map((g) => ({ ...g, list: [...g.list].sort((a, b) => ORDER[a.report_type] - ORDER[b.report_type] || (a.issue_date ?? '').localeCompare(b.issue_date ?? '')) }));
    return { y, sections, count: yr.length };
  }).filter((g) => g.count);
  const orphan = reports.filter((r) => !years.some((y) => y.id === r.academic_year_id));
  const Row = ({ r }: { r: Report }) => (
    <button onClick={() => setOpen(r)} className={cx('card w-full text-left px-4 py-3 hover:shadow-pop transition-shadow flex items-center gap-3', r.invalid && 'opacity-60')} data-report={r.id}>
      {r.report_type === 'exam' ? <ClipboardCheck size={18} className="text-accent" /> : <FileText size={18} className="text-accent" />}
      <div className="flex-1 min-w-0"><div className="font-medium">{r.title}</div><div className="text-[12px] text-muted">{REPORT_TYPE_LABEL[r.report_type]}{r.issue_date ? ` · issued ${r.issue_date}` : ''} · {r.entries.length} subjects{r.report_type === 'exam' ? ' · not counted in GPA' : ''}</div></div>
      {r.resource_id && <Badge tone="muted">Original</Badge>}
      {r.invalid ? <Badge tone="muted">Imported in error</Badge> : r.verified ? <Badge tone="ok">Official · verified</Badge> : <Badge tone="warn">Not verified</Badge>}
    </button>
  );
  return (
    <div>
      <PageHeader title="Reports" subtitle="Official report cards and exam reports, by year and semester. They are kept separate from your own estimates." actions={<><AskAi prompt="Help me understand my report: which subjects look strongest and where should I focus next?" ctx={['grades']} />{reports.length > 1 && <Button icon={GitCompare} onClick={() => setCompare(true)}>Compare reports</Button>}{!readOnly && <Button icon={ClipboardCheck} onClick={() => setExamImport(year?.id ?? '')} data-testid="import-exam-report">Import Exam Report</Button>}{!readOnly && <Button variant="primary" icon={Upload} onClick={() => setImporting(year?.id ?? '')}>Upload report</Button>}</>} />
      {sorted.length ? (
        <div className="space-y-5" data-testid="reports-grouped">
          {groups.map(({ y, sections }) => (
            <section key={y.id}>
              <h2 className="font-semibold text-[15px] mb-2 flex items-center gap-2">{y.grade_level || y.name} <span className="text-[12px] text-muted font-normal">{y.name}</span>{y.status === 'archived' && <Badge tone="muted">Historical</Badge>}{y.id === year?.id && <Badge tone="accent">Current</Badge>}</h2>
              <div className="space-y-3">
                {sections.map((g) => <div key={g.key} data-section={g.label}><div className="section-title mb-1">{g.label}</div><div className="space-y-2">{g.list.map((r) => <Row key={r.id} r={r} />)}</div></div>)}
              </div>
            </section>
          ))}
          {orphan.length > 0 && <section><h2 className="font-semibold text-[15px] mb-2">Without an academic year</h2><div className="space-y-2">{orphan.map((r) => <Row key={r.id} r={r} />)}</div></section>}
        </div>
      ) : (
        <Empty icon={FileText} title="No reports yet" action={!readOnly && <Button variant="primary" icon={Upload} onClick={() => setImporting(year?.id ?? '')}>Upload a report card</Button>}>PDF, photo, screenshot, Excel, CSV or Word. English and Spanish supported. You review everything before it is saved.</Empty>
      )}
      {compare && <CompareModal reports={sorted.filter((r) => !r.invalid)} onClose={() => setCompare(false)} />}
    </div>
  );
}

function ReportDetail({ report, onBack }: { report: Report; onBack: () => void }) {
  const assessments = useAllTable('assessments');
  const subjects = useAllTable('subjects');
  const periods = useAllTable('academic_periods');
  const years = useAllTable('academic_years');
  const { table, opts } = useGradeOptions();
  const { confirm, toast } = useDialogs();
  const [edit, setEdit] = useState(false);
  const [doc, setDoc] = useState<string | null>(null);
  const { readOnly } = useYear();
  const toggleInvalid = async () => {
    if (!report.invalid && !(await confirm({ title: 'Mark this report as imported in error?', message: 'It is kept and can be restored, but it is no longer used for GPA, comparisons or achievements. Results it added to a semester stop counting.', confirmLabel: 'Mark as imported in error' }))) return;
    const r: any = await api.examReports.setInvalid(report.id, !report.invalid);
    toast(report.invalid ? `Restored${r.changed ? ` — ${r.changed} result(s) count again` : ''}` : 'Marked as imported in error');
  };
  const cmp = useMemo(() => compareReport(report, assessments, subjects, periods, opts, table), [report, assessments, subjects, periods, opts, table]);
  const y = years.find((x) => x.id === report.academic_year_id);
  const g = reportGpa(report, y?.programme ?? 'myp', (id) => subjects.find((s) => s.id === id)?.credits ?? 1, table);
  const icon = (c: SubjectComparison) => (c.status === 'consistent' ? <Minus size={13} className="text-ok" /> : c.status === 'higher_than_recorded' ? <ArrowUp size={13} className="text-accent" /> : c.status === 'lower_than_recorded' ? <ArrowDown size={13} className="text-warn" /> : null);
  if (edit && report.report_type === 'exam') return <ExamReportImport report={report} yearId={report.academic_year_id} onDone={() => setEdit(false)} />;
  return (
    <div>
      <PageHeader title={report.title} subtitle={`${y?.name ?? ''} · ${REPORT_TYPE_LABEL[report.report_type]}${report.issue_date ? ` · issued ${report.issue_date}` : ''}${report.period_id ? ` · covers ${periods.find((p) => p.id === report.period_id)?.name}` : ''}`} actions={<><Button variant="ghost" onClick={onBack}>Back</Button>{report.resource_id && <Button icon={Eye} onClick={async () => { const f: any = await api.files.readResource(report.resource_id!); setDoc(f.mime.startsWith('image/') ? `data:${f.mime};base64,${f.bytes}` : null); if (!f.mime.startsWith('image/')) api.files.open(report.resource_id!); }}>Original</Button>}{!readOnly && <Button onClick={() => setEdit(true)}>Edit</Button>}{!readOnly && <Button variant="ghost" icon={report.invalid ? RotateCcw : Ban} onClick={toggleInvalid}>{report.invalid ? 'Restore' : 'Imported in error'}</Button>}<Button variant="ghost" icon={Trash2} onClick={async () => { if (await confirm({ title: 'Delete this report?', message: 'The extracted grades are deleted. Your recorded assessments are not affected. The original document stays in the Knowledge Bank unless you delete it there.', danger: true, confirmLabel: 'Delete' })) { for (const a of assessments.filter((x) => x.report_id === report.id)) await db.remove('assessments', a.id); await db.remove('reports', report.id); onBack(); } }} /></>} />
      {report.invalid && <div className="mb-3 rounded-xl border border-line bg-hover px-3 py-2 text-[12.5px]">Marked as imported in error: kept for your records but not used for GPA, comparisons or achievements.</div>}
      {report.report_type === 'exam' && <div className="mb-3 rounded-xl border border-line bg-hover px-3 py-2 text-[12.5px]" data-testid="exam-report-detail">Examination report{report.season_id ? ` · ${periods.find((p) => p.id === report.season_id)?.name ?? ''}` : ''}. Never counted in GPA. {report.entries.filter((e) => e.contributes).length} result(s) count as semester evidence: {report.entries.filter((e) => e.contributes).map((e) => e.subject_name).join(', ') || 'none'}.{report.entries.some((e) => e.percent !== null || e.total !== null) && <> Scores: {report.entries.filter((e) => e.percent !== null || e.total !== null).map((e) => `${e.subject_name} ${e.total !== null ? `${e.total}/${e.max_total}` : ''}${e.percent !== null ? ` ${e.percent}%` : ''}`).join(' · ')}</>}</div>}
      <div className="grid sm:grid-cols-3 gap-3 mb-4">
        <div className="card px-4 py-3"><div className="text-[12px] text-muted">GPA from reported grades (school table)</div><div className="text-[22px] font-semibold tabular">{g.gpa?.toFixed(2) ?? '–'}</div></div>
        <div className="card px-4 py-3"><div className="text-[12px] text-muted">GPA printed on the report</div><div className="text-[22px] font-semibold tabular">{report.official_gpa?.toFixed(2) ?? '–'}</div></div>
        <div className="card px-4 py-3"><div className="text-[12px] text-muted">Counts toward cumulative GPA</div><div className="mt-1"><Checkbox checked={report.counts_for_gpa} onChange={(v) => db.update('reports', report.id, { counts_for_gpa: v }).then(() => toast(v ? 'Included — only one report per year is used' : 'Excluded'))} label={report.counts_for_gpa ? 'Yes (chosen)' : 'Automatic'} /></div></div>
      </div>
      <Card title="Official grades vs. your recorded evidence">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] min-w-[720px]">
            <thead><tr className="text-left text-[12px] text-muted border-b border-line"><th className="py-2">Subject</th><th className="text-center">Official</th><th className="text-center">MINED</th><th className="text-center">USA</th><th className="text-center">GPA</th><th className="text-center">Your estimate</th><th className="text-center">Diff.</th><th>Evidence</th></tr></thead>
            <tbody>
              {cmp.map((c, i) => (
                <tr key={i} className="border-b border-line/70 align-top">
                  <td className="py-2"><span className="flex items-center gap-1.5"><SubjectDot color={subjects.find((s) => s.id === c.subject_id)?.color} />{c.subject_name}</span>{report.entries[i]?.effort !== null && <div className="text-[11px] text-subtle">effort {report.entries[i].effort}</div>}</td>
                  <td className="text-center font-semibold">{c.official ?? report.entries[i]?.ib_grade ?? '–'}</td>
                  <td className="text-center tabular">{c.official_mined?.toFixed(1) ?? '–'}</td>
                  <td className="text-center">{c.official_usa ?? '–'}</td>
                  <td className="text-center tabular">{c.official_gpa ?? '–'}</td>
                  <td className="text-center tabular">{c.estimated ?? '–'}</td>
                  <td className="text-center"><span className="inline-flex items-center gap-0.5">{icon(c)}{c.difference !== null ? (c.difference > 0 ? '+' : '') + c.difference : ''}</span></td>
                  <td className="text-[12px] text-muted max-w-[300px]">
                    {c.status === 'consistent' && 'Consistent with your recorded evidence.'}
                    {c.status === 'no_evidence' && (c.subject_id ? 'No recorded summative evidence for this period.' : 'Not matched to one of your subjects.')}
                    {c.status === 'no_official' && 'No grade on the report.'}
                    {(c.status === 'higher_than_recorded' || c.status === 'lower_than_recorded') && <>Possible factors (not confirmed): {c.possibleFactors.join('; ')}.</>}
                    <div className="text-subtle">{c.summativeCount} summative · {c.formativeCount} formative recorded</div>
                    {c.criteria.some((x) => x.official !== null) && <div className="text-subtle">Criteria (report / yours): {c.criteria.filter((x) => x.official !== null || x.estimated !== null).map((x) => `${x.criterion} ${x.official ?? '–'}/${x.estimated ?? '–'}`).join(' · ')}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="text-[12px] text-subtle mt-2">MYP final grades are a teacher’s best-fit judgement over the whole period, so a difference doesn’t mean either number is wrong. Your estimate uses: {opts.method === 'latest' ? 'most recent' : opts.method} summative level per criterion.</div>
      </Card>
      {report.entries.some((e) => e.comment) && <Card title="Teacher comments" className="mt-4">{report.entries.filter((e) => e.comment).map((e) => <div key={e.id} className="mb-3 text-[13px]"><b>{e.subject_name}</b>{e.teacher && <span className="text-muted"> · {e.teacher}</span>}<p className="text-muted whitespace-pre-wrap">{e.comment}</p></div>)}</Card>}
      {edit && <EntriesEditor report={report} onClose={() => setEdit(false)} />}
      <Modal open={!!doc} onClose={() => setDoc(null)} title="Original report" width={900}>{doc && <img src={doc} alt="Original report" className="w-full" />}</Modal>
    </div>
  );
}

function EntryTable({ entries, setEntries, yearId }: { entries: ReportEntry[]; setEntries: (e: ReportEntry[]) => void; yearId?: string | null }) {
  const { everything } = useSubjects();
  const { year } = useYear();
  const subs = everything.filter((s) => s.academic_year_id === (yearId === undefined ? year?.id : yearId));
  const set = (i: number, p: Partial<ReportEntry>) => setEntries(entries.map((e, j) => (j === i ? { ...e, ...p, confidence: 1 } : e)));
  const num = (v: string, max: number, int = true) => (v === '' ? null : Math.max(0, Math.min(max, int ? Math.round(+v) : +v)));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12.5px] min-w-[760px]">
        <thead><tr className="text-left text-[11.5px] text-muted"><th className="py-1">Subject on report</th><th>Your subject</th><th className="w-16">MYP</th><th className="w-16">IB</th><th className="w-20">MINED</th><th className="w-16">USA</th><th className="w-16">GPA</th><th className="w-16" title="Effort grade, 1–4 (4 = highest). Used for effort awards; separate from GPA.">Effort 1–4</th><th className="w-8" /></tr></thead>
        <tbody>
          {entries.map((e, i) => [
            <tr key={e.id} className={cx('align-top', e.confidence < 0.75 && 'bg-warn/10')}>
              <td className="py-1 pr-1"><Input className="!h-8" value={e.subject_name} onChange={(x) => set(i, { subject_name: x.target.value })} />{e.confidence < 0.75 && <div className="text-[10.5px] text-warn"><AlertTriangle size={10} className="inline" /> check</div>}</td>
              <td className="pr-1"><Select className="!h-8" value={e.subject_id ?? ''} onChange={(x) => set(i, { subject_id: x.target.value || null })}><option value="">Not matched</option>{subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></td>
              <td className="pr-1"><Input className="!h-8" type="number" min={1} max={7} value={e.myp_grade ?? ''} onChange={(x) => set(i, { myp_grade: num(x.target.value, 7) })} /></td>
              <td className="pr-1"><Input className="!h-8" type="number" min={1} max={7} step={0.5} value={e.ib_grade ?? ''} onChange={(x) => set(i, { ib_grade: num(x.target.value, 7, false) })} /></td>
              <td className="pr-1"><Input className="!h-8" type="number" min={0} max={10} step={0.01} value={e.mined ?? ''} onChange={(x) => set(i, { mined: num(x.target.value, 10, false) })} placeholder={e.myp_grade ? String(mypRow(e.myp_grade)?.mined.toFixed(1)) : ''} /></td>
              <td className="pr-1"><Input className="!h-8" value={e.usa ?? ''} onChange={(x) => set(i, { usa: x.target.value.toUpperCase().slice(0, 2) || null })} placeholder={e.myp_grade ? mypRow(e.myp_grade)?.usa : ''} /></td>
              <td className="pr-1"><Input className="!h-8" type="number" min={0} max={4} step={0.1} value={e.gpa ?? ''} onChange={(x) => set(i, { gpa: num(x.target.value, 4, false) })} placeholder={e.myp_grade ? String(mypRow(e.myp_grade)?.gpa) : ''} /></td>
              <td className="pr-1"><Input className="!h-8" type="number" min={1} max={4} aria-label="Effort grade (1–4)" value={e.effort ?? ''} onChange={(x) => set(i, { effort: num(x.target.value, 10) })} /></td>
              <td><button className="text-subtle hover:text-danger mt-2" aria-label="Remove row" onClick={() => setEntries(entries.filter((_, j) => j !== i))}><Trash2 size={13} /></button></td>
            </tr>,
            <tr key={e.id + '-d'} className={cx('border-b border-line', e.confidence < 0.75 && 'bg-warn/10')}>
              <td colSpan={9} className="pb-2">
                <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                  Criteria {(['A', 'B', 'C', 'D'] as const).map((k) => <label key={k} className="flex items-center gap-0.5">{k}<Input className="!h-7 !w-12" type="number" min={0} max={8} aria-label={`${e.subject_name} criterion ${k}`} value={e.criteria[k] ?? ''} onChange={(x) => set(i, { criteria: { ...e.criteria, [k]: num(x.target.value, 8) } })} /></label>)}
                  <Input className="!h-7 flex-1 min-w-[180px]" placeholder="Teacher comment (optional)" value={e.comment} onChange={(x) => set(i, { comment: x.target.value })} />
                </div>
              </td>
            </tr>,
          ])}
        </tbody>
      </table>
      <Button size="sm" variant="ghost" icon={Plus} onClick={() => setEntries([...entries, { id: uid(), subject_name: '', subject_id: null, myp_grade: null, ib_grade: null, mined: null, gpa: null, usa: null, effort: null, criteria: { A: null, B: null, C: null, D: null }, teacher: '', comment: '', confidence: 1, ...EXAM_ENTRY_DEFAULTS }])}>Add subject</Button>
      <div className="text-[11.5px] text-subtle mt-1">Leave MINED/USA/GPA empty to derive them from the MYP grade with your school table (shown as hints). Only fill them if the report prints different values.</div>
    </div>
  );
}

function EntriesEditor({ report, onClose }: { report: Report; onClose: () => void }) {
  const [entries, setEntries] = useState(report.entries);
  const [meta, setMeta] = useState({ title: report.title, issue_date: report.issue_date, official_gpa: report.official_gpa, report_type: report.report_type, period_id: report.period_id });
  const periods = useTable('academic_periods');
  const { toast } = useDialogs();
  return (
    <Modal open onClose={onClose} title="Edit report" width={980} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => { try { await db.update('reports', report.id, { ...meta, entries, verified: true }); toast('Saved'); onClose(); } catch (e: any) { toast(e.message, 'danger'); } }}>Save</Button></>}>
      <div className="grid sm:grid-cols-4 gap-3 mb-3">
        <Field label="Title"><Input value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} /></Field>
        <Field label="Type"><Select value={meta.report_type} onChange={(e) => setMeta({ ...meta, report_type: e.target.value as any })}>{REPORT_TYPES.map((t) => <option key={t} value={t}>{REPORT_TYPE_LABEL[t]}</option>)}</Select></Field>
        <Field label="Covers period"><Select value={meta.period_id ?? ''} onChange={(e) => setMeta({ ...meta, period_id: e.target.value || null })}><option value="">—</option>{periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        <Field label="Issued"><Input type="date" value={meta.issue_date ?? ''} onChange={(e) => setMeta({ ...meta, issue_date: e.target.value || null })} /></Field>
      </div>
      <EntryTable entries={entries} setEntries={setEntries} />
    </Modal>
  );
}

function ImportReport({ onDone, yearId, onExam }: { onDone: (r?: Report) => void; yearId: string | null; onExam?: (yearId: string | null) => void }) {
  const { everything } = useSubjects();
  const { years } = useYear();
  const [yid, setYid] = useState(yearId);
  const year = years.find((y) => y.id === yid) ?? null;
  const periods = useAllTable('academic_periods').filter((p) => p.academic_year_id === yid);
  const { today } = useNow();
  const settings = useSettings();
  const { toast, confirm } = useDialogs();
  const reports = useAllTable('reports');
  const fileRef = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<'setup' | 'working' | 'review'>('setup');
  const [meta, setMeta] = useState({ report_type: 'interim1' as Report['report_type'], period_id: null as string | null, issue_date: today, title: '' });
  const [progress, setProgress] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [entries, setEntries] = useState<ReportEntry[]>([]);
  const [issues, setIssues] = useState<string[]>([]);
  const [gpa, setGpa] = useState<number | null>(null);
  const [resourceId, setResourceId] = useState<string | null>(null);
  const subs = everything.filter((s) => s.academic_year_id === year?.id);
  const run = async (doc: { name: string; mime: string; bytes: Uint8Array<ArrayBuffer> }) => {
    setStage('working');
    try {
      const r = await importReport({ ...doc, pages: [] }, subs, year?.programme ?? 'myp', (m) => setProgress(m));
      setPages(r.pages);
      setText(r.text);
      setEntries(r.draft.entries);
      setIssues(r.draft.issues);
      setGpa(r.draft.official_gpa);
      setStage('review');
    } catch (e: any) {
      toast(e.message, 'danger');
      setStage('setup');
    }
  };
  const save = async () => {
    const data = { title: meta.title || `${REPORT_TYPE_LABEL[meta.report_type]} ${year?.name ?? ''}`.trim(), report_type: meta.report_type, period_id: meta.period_id, issue_date: meta.issue_date, entries: entries.map((e) => ({ ...e, confidence: 1 })), official_gpa: gpa, resource_id: resourceId, verified: true, academic_year_id: yid };
    try {
      // The same report twice is not saved twice: show what differs and let the student replace the earlier one.
      const dup = duplicateReport(reports, yid, meta.report_type);
      if (dup) {
        const diff = reportDiff(dup.entries, entries);
        if (!(await confirm({ title: `${year?.name ?? 'This year'} already has a ${REPORT_TYPE_LABEL[meta.report_type]}`, message: diff.length ? `Differences: ${diff.slice(0, 8).join('; ')}${diff.length > 8 ? '…' : ''}. Replace the saved one with this? Its original document stays in the Knowledge Bank.` : 'It has the same grades. Replace it with this one (for example to attach this original)?', confirmLabel: 'Replace it' }))) return;
        await db.update('reports', dup.id, data);
        toast('Report replaced — your recorded grades were not changed');
        return onDone({ ...dup, ...data } as Report);
      }
      const r = await db.create('reports', data);
      toast('Report saved — your recorded grades were not changed');
      onDone(r);
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  return (
    <div>
      <PageHeader title="Upload report card" subtitle="Read on this device. Nothing changes your recorded grades — the report is stored separately for comparison." actions={<Button variant="ghost" onClick={() => onDone()}>Cancel</Button>} />
      {stage === 'setup' && (
        <Card>
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Report type"><Select value={meta.report_type} onChange={(e) => (e.target.value === 'exam' && onExam ? onExam(yid) : setMeta({ ...meta, report_type: e.target.value as any }))}>{REPORT_TYPES.map((t) => <option key={t} value={t}>{REPORT_TYPE_LABEL[t]}</option>)}</Select></Field>
            <Field label="Period it covers" hint={suggestPeriod(periods, meta.issue_date) ? `Issue date falls in ${suggestPeriod(periods, meta.issue_date)!.name}` : undefined}><Select value={meta.period_id ?? ''} onChange={(e) => setMeta({ ...meta, period_id: e.target.value || null })}><option value="">—</option>{periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
            <Field label="Issue date"><Input type="date" value={meta.issue_date} onChange={(e) => setMeta({ ...meta, issue_date: e.target.value })} /></Field>
          </div>
          <div className="grid sm:grid-cols-3 gap-3 mt-3"><Field label="Academic year" hint="Use Academic History → Add previous academic year for earlier years."><Select value={yid ?? ''} onChange={(e) => (setYid(e.target.value || null), setMeta({ ...meta, period_id: null }))}>{years.filter((y) => y.status !== 'archived' || y.unlocked).map((y) => <option key={y.id} value={y.id}>{y.name}{y.grade_level ? ` · ${y.grade_level}` : ''}</option>)}</Select></Field></div>
          <div className="mt-5 flex flex-wrap gap-2">
            {api.platform === 'desktop' ? <Button variant="primary" icon={Upload} onClick={async () => { const f: any = await api.files.pickDocument({ purpose: 'report' }); if (f) (setResourceId(f.resource_id), run({ name: f.name, mime: f.mime, bytes: b64ToBytes(f.bytes) })); }}>Choose report file…</Button>
              : <><input ref={fileRef} type="file" accept="image/*,.pdf,.csv,.xlsx,.docx,.txt" className="hidden" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; const bytes = new Uint8Array(await file.arrayBuffer()); const r: any = await (api.files as any).storeDocument?.({ purpose: 'report', name: file.name, mime: file.type, bytes }); if (r) setResourceId(r.resource_id); run({ name: file.name, mime: file.type, bytes }); }} /><Button variant="primary" icon={Upload} onClick={() => fileRef.current?.click()}>Choose from Files, Photos or camera</Button></>}
            <Button onClick={() => (setEntries([]), setIssues([]), setPages([]), setText('Entered manually.'), setStage('review'))}>Enter manually</Button>
          </div>
        </Card>
      )}
      {stage === 'working' && <Card><div className="py-14 text-center"><Loader2 className="animate-spin mx-auto mb-3 text-accent" /><div className="text-[13.5px]">{progress || 'Reading…'}</div></div></Card>}
      {stage === 'review' && (
        <div className="space-y-4">
          {issues.length > 0 && <div className="rounded-xl border border-warn/30 bg-warn/[0.06] p-3 text-[12.5px] space-y-1"><div className="font-medium text-warn"><AlertTriangle size={14} className="inline" /> Please check</div>{issues.map((n, i) => <div key={i}>• {n}</div>)}</div>}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Card title="Original">{pages.length ? <div className="overflow-auto max-h-[70vh] space-y-2">{pages.map((p, i) => <img key={i} src={p} alt={`Page ${i + 1}`} className="w-full" />)}</div> : <pre className="text-[11.5px] whitespace-pre-wrap max-h-[60vh] overflow-auto">{text}</pre>}</Card>
            <Card title={`Extracted grades (${entries.length})`}><EntryTable entries={entries} setEntries={setEntries} yearId={yid} /><div className="mt-3 flex items-center gap-2 text-[12.5px]"><span className="text-muted">GPA printed on the report</span><Input className="!w-24 !h-8" type="number" step={0.01} min={0} max={4} value={gpa ?? ''} onChange={(e) => setGpa(e.target.value === '' ? null : +e.target.value)} /></div></Card>
          </div>
          <div className="flex justify-end gap-2"><Button onClick={() => setStage('setup')}>Start over</Button><Button variant="primary" icon={Check} disabled={!entries.length} onClick={save}>Confirm and save</Button></div>
          {settings.ai_cloud.enabled && <div className="text-[12px] text-subtle text-right">Cloud AI extraction is turned on in Settings but was not used: the local reader handled this document.</div>}
        </div>
      )}
    </div>
  );
}

function CompareModal({ reports, onClose }: { reports: Report[]; onClose: () => void }) {
  const [a, setA] = useState(reports[1]?.id ?? '');
  const [b, setB] = useState(reports[0]?.id ?? '');
  const ra = reports.find((r) => r.id === a);
  const rb = reports.find((r) => r.id === b);
  const rows = ra && rb ? compareReports(ra, rb) : [];
  return (
    <Modal open onClose={onClose} title="Compare reports" width={620}>
      <div className="grid grid-cols-2 gap-3 mb-3">
        <Select value={a} onChange={(e) => setA(e.target.value)} aria-label="First report">{reports.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}</Select>
        <Select value={b} onChange={(e) => setB(e.target.value)} aria-label="Second report">{reports.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}</Select>
      </div>
      <table className="w-full text-[13px]"><tbody>{rows.map((r) => <tr key={r.name} className="border-b border-line/60"><td className="py-1.5">{r.name}</td><td className="text-center tabular">{r.a ?? '–'}</td><td className="text-center tabular">{r.b ?? '–'}</td><td className="text-center w-14">{r.change === null ? '' : r.change > 0 ? <span className="text-ok">▲ {r.change}</span> : r.change < 0 ? <span className="text-danger">▼ {-r.change}</span> : <span className="text-muted">=</span>}</td></tr>)}</tbody></table>
    </Modal>
  );
}
export { matchSubject, format, parseISO, Segmented, Textarea };
