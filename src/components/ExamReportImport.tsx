import { useMemo, useRef, useState } from 'react';
import { Upload, Loader2, AlertTriangle, Check, Plus, Info } from 'lucide-react';
import { Badge, Button, Card, Checkbox, Field, Input, PageHeader, Select, cx, useDialogs } from './ui';
import { api } from '../lib/api';
import { useAllTable, useNow, useSubjects, useYear } from '../lib/store';
import { importReport, b64ToBytes } from '../lib/docimport';
import { findManualDuplicate, hasCriteria, type Contribution } from '../../shared/examreport';
import { yearSemesters, semesterFor } from '../../shared/semesters';
import { EXAM_ENTRY_DEFAULTS, type Report, type ReportEntry } from '../../shared/schema';
import { uid } from '../../shared/dates';

type Entry = ReportEntry & { include: boolean; exam_link: string; contribution: Contribution; existing_assessment: string };
const CONTRIB_LABEL: Record<Contribution, string> = { none: 'Official result only', new: 'Count for the semester (new record)', link: 'Link to my existing record', update: 'Update my existing record with these levels' };

/**
 * Import an examination report (PDF, photo or screenshot; several pages and subjects). Every value is reviewed
 * next to the original before anything is saved. Per subject the student decides whether the result counts as
 * semester evidence; criteria are only taken from the report, never derived from an overall grade.
 */
export function ExamReportImport({ report, yearId, onDone }: { report?: Report | null; yearId: string | null; onDone: (r?: Report) => void }) {
  const { everything } = useSubjects();
  const { years } = useYear();
  const { today } = useNow();
  const { toast } = useDialogs();
  const periods = useAllTable('academic_periods');
  const exams = useAllTable('exams');
  const assessments = useAllTable('assessments');
  const fileRef = useRef<HTMLInputElement>(null);
  const [yid] = useState(report?.academic_year_id ?? yearId);
  const year = years.find((y) => y.id === yid) ?? null;
  const yp = periods.filter((p) => p.academic_year_id === yid);
  const seasons = yp.filter((p) => p.kind === 'exam_season' && p.status !== 'cancelled');
  const sems = year ? yearSemesters(yp, year.id) : [];
  const subs = everything.filter((s) => s.academic_year_id === yid);
  const [meta, setMeta] = useState({ title: report?.title ?? '', issue_date: report?.issue_date ?? today, season_id: report?.season_id ?? seasons[seasons.length - 1]?.id ?? '', period_id: report?.period_id ?? '', scale: 'myp' as 'myp' | 'percent' | 'mined' });
  const season = seasons.find((s) => s.id === meta.season_id) ?? null;
  const semId = meta.period_id || season?.parent_id || (year ? semesterFor({ date: season?.start_date ?? meta.issue_date }, year, yp) : null) || '';
  const [stage, setStage] = useState<'setup' | 'working' | 'review'>(report ? 'review' : 'setup');
  const [progress, setProgress] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [issues, setIssues] = useState<string[]>([]);
  const [resourceId, setResourceId] = useState<string | null>(report?.resource_id ?? null);
  const [saving, setSaving] = useState(false);
  const examFor = (e: Pick<ReportEntry, 'subject_id' | 'exam_date'>) => exams.find((x) => x.academic_year_id === yid && x.subject_id === e.subject_id && (meta.season_id ? x.season_id === meta.season_id : true) && (!e.exam_date || x.date === e.exam_date)) ?? null;
  const prep = (list: ReportEntry[]): Entry[] => list.map((e) => {
    const ex = examFor(e);
    const dup = e.subject_id ? findManualDuplicate(e, ex, assessments, report?.id) : null;
    const mine = e.assessment_id ? assessments.find((a) => a.id === e.assessment_id) : null;
    const contribution: Contribution = mine ? (mine.report_id === report?.id ? 'new' : 'link') : 'none';
    return { ...e, include: true, exam_link: ex?.id ?? '', contribution, existing_assessment: mine && mine.report_id !== report?.id ? mine.id : dup ?? '' };
  });
  const [entries, setEntries] = useState<Entry[]>(() => (report ? prep(report.entries) : []));
  const set = (i: number, p: Partial<Entry>) => setEntries((es) => es.map((e, j) => (j === i ? { ...e, ...p, confidence: 1 } : e)));
  const num = (v: string, max: number, int = true) => (v === '' ? null : Math.max(0, Math.min(max, int ? Math.round(+v) : +v)));
  const run = async (doc: { name: string; mime: string; bytes: Uint8Array<ArrayBuffer> }) => {
    setStage('working');
    try {
      const r = await importReport({ ...doc, pages: [] }, subs, year?.programme ?? 'myp', (m) => setProgress(m));
      setPages(r.pages);
      setText(r.text);
      setEntries(prep(r.draft.entries));
      setIssues(r.draft.issues);
      setStage('review');
    } catch (e: any) {
      toast(e.message, 'danger');
      setStage('setup');
    }
  };
  const chosen = entries.filter((e) => e.include);
  const counted = chosen.filter((e) => e.contribution !== 'none');
  const save = async () => {
    if (!year) return;
    setSaving(true);
    try {
      const r: any = await api.examReports.save({ id: report?.id ?? null, academic_year_id: year.id, title: meta.title || `${season?.name ?? 'Examination'} report`, issue_date: meta.issue_date || null, season_id: meta.season_id || null, period_id: semId || null, resource_id: resourceId, entries: chosen.map(({ include, ...e }) => ({ ...e, exam_link: e.exam_link || null, existing_assessment: e.existing_assessment || null })) });
      toast(`Exam report saved${r.created ? ` — ${r.created} result${r.created === 1 ? '' : 's'} added to ${sems.find((s) => s.id === semId)?.name ?? 'the semester'}` : ''}${r.linked + r.updated ? `, ${r.linked + r.updated} linked to your records` : ''}. It is not counted in GPA.`);
      onDone(r.report);
    } catch (e: any) {
      toast(e.message, 'danger');
    } finally {
      setSaving(false);
    }
  };
  const blank = (): Entry => ({ id: uid(), subject_name: '', subject_id: null, myp_grade: null, ib_grade: null, mined: null, gpa: null, usa: null, effort: null, criteria: { A: null, B: null, C: null, D: null }, teacher: '', comment: '', confidence: 1, ...EXAM_ENTRY_DEFAULTS, include: true, exam_link: '', contribution: 'none', existing_assessment: '' });
  const candidates = useMemo(() => (sid: string | null) => assessments.filter((a) => a.academic_year_id === yid && a.subject_id === sid && a.source === 'assessment' && (!a.report_id || a.report_id === report?.id)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 25), [assessments, yid, report?.id]);

  return (
    <div data-testid="exam-report-import">
      <PageHeader title={report ? `Edit ${report.title}` : 'Import exam report'} subtitle="Read on this device. Exam reports are official results: they are never counted in GPA, and nothing becomes semester evidence unless you choose it." actions={<Button variant="ghost" onClick={() => onDone()}>Cancel</Button>} />
      {stage === 'setup' && (
        <Card>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Field label="Examination season"><Select value={meta.season_id} onChange={(e) => setMeta({ ...meta, season_id: e.target.value })} aria-label="Examination season"><option value="">Not linked</option>{seasons.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.start_date})</option>)}</Select></Field>
            <Field label="Semester"><Select value={semId} onChange={(e) => setMeta({ ...meta, period_id: e.target.value })} aria-label="Semester"><option value="">Not set</option>{sems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
            <Field label="Issue date"><Input type="date" value={meta.issue_date} onChange={(e) => setMeta({ ...meta, issue_date: e.target.value })} /></Field>
            <Field label="Grading scale on the report"><Select value={meta.scale} onChange={(e) => setMeta({ ...meta, scale: e.target.value as any })}><option value="myp">MYP 1–7 with criteria</option><option value="percent">Percentage / score</option><option value="mined">MINED 0–10</option></Select></Field>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            {api.platform === 'desktop' ? <Button variant="primary" icon={Upload} onClick={async () => { const f: any = await api.files.pickDocument({ purpose: 'report' }); if (f) (setResourceId(f.resource_id), run({ name: f.name, mime: f.mime, bytes: b64ToBytes(f.bytes) })); }}>Choose exam report…</Button>
              : <><input ref={fileRef} type="file" accept="image/*,.pdf" className="hidden" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; const bytes = new Uint8Array(await file.arrayBuffer()); const r: any = await (api.files as any).storeDocument?.({ purpose: 'report', name: file.name, mime: file.type, bytes }); if (r) setResourceId(r.resource_id); run({ name: file.name, mime: file.type, bytes }); }} /><Button variant="primary" icon={Upload} onClick={() => fileRef.current?.click()}>Choose from Files, Photos or camera</Button></>}
            <Button onClick={() => (setEntries([blank()]), setText('Entered manually.'), setStage('review'))}>Enter manually</Button>
          </div>
        </Card>
      )}
      {stage === 'working' && <Card><div className="py-14 text-center"><Loader2 className="animate-spin mx-auto mb-3 text-accent" /><div className="text-[13.5px]">{progress || 'Reading…'}</div></div></Card>}
      {stage === 'review' && (
        <div className="space-y-4">
          {issues.length > 0 && <div className="rounded-xl border border-warn/30 bg-warn/[0.06] p-3 text-[12.5px] space-y-1"><div className="font-medium text-warn"><AlertTriangle size={14} className="inline" /> Please check</div>{issues.map((n, i) => <div key={i}>• {n}</div>)}</div>}
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4">
            <Card title="Original">{pages.length ? <div className="overflow-auto max-h-[75vh] space-y-2">{pages.map((p, i) => <img key={i} src={p} alt={`Page ${i + 1}`} className="w-full" />)}</div> : <pre className="text-[11.5px] whitespace-pre-wrap max-h-[60vh] overflow-auto">{text || (report ? 'Editing the saved report.' : '')}</pre>}</Card>
            <div className="space-y-3" data-testid="exam-report-rows">
              <Card>
                <div className="grid sm:grid-cols-3 gap-2">
                  <Field label="Title"><Input value={meta.title} placeholder={`${season?.name ?? 'Examination'} report`} onChange={(e) => setMeta({ ...meta, title: e.target.value })} /></Field>
                  <Field label="Examination season"><Select value={meta.season_id} onChange={(e) => setMeta({ ...meta, season_id: e.target.value })}><option value="">Not linked</option>{seasons.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
                  <Field label="Semester"><Select value={semId} onChange={(e) => setMeta({ ...meta, period_id: e.target.value })}><option value="">Not set</option>{sems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
                </div>
              </Card>
              {entries.map((e, i) => {
                const crit = hasCriteria(e);
                const cands = candidates(e.subject_id);
                const seasonExams = exams.filter((x) => x.academic_year_id === yid && (!e.subject_id || x.subject_id === e.subject_id) && (!meta.season_id || x.season_id === meta.season_id || !x.season_id));
                return (
                  <div key={e.id} className={cx('card p-3 space-y-2', !e.include && 'opacity-60', e.confidence < 0.75 && 'ring-1 ring-warn/50')} data-testid="exam-report-row">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Checkbox checked={e.include} onChange={(v) => set(i, { include: v })} label="Include" />
                      <Input className="!h-8 !w-56" value={e.subject_name} onChange={(x) => set(i, { subject_name: x.target.value })} aria-label="Subject on report" />
                      <Select className="!h-8 !w-48" value={e.subject_id ?? ''} onChange={(x) => set(i, { subject_id: x.target.value || null })} aria-label="Your subject"><option value="">Not matched</option>{subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
                    </div>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                      <Field label="MYP"><Input type="number" min={1} max={7} value={e.myp_grade ?? ''} onChange={(x) => set(i, { myp_grade: num(x.target.value, 7) })} /></Field>
                      <Field label="Score"><Input type="number" min={0} value={e.total ?? ''} onChange={(x) => set(i, { total: num(x.target.value, 1000) })} /></Field>
                      <Field label="Out of"><Input type="number" min={0} value={e.max_total ?? ''} onChange={(x) => set(i, { max_total: num(x.target.value, 1000) })} /></Field>
                      <Field label="%"><Input type="number" min={0} max={100} step={0.1} value={e.percent ?? ''} onChange={(x) => set(i, { percent: num(x.target.value, 100, false) })} /></Field>
                      <Field label="MINED"><Input type="number" min={0} max={10} step={0.01} value={e.mined ?? ''} onChange={(x) => set(i, { mined: num(x.target.value, 10, false) })} /></Field>
                      <Field label="Exam date"><Input type="date" value={e.exam_date ?? ''} onChange={(x) => set(i, { exam_date: x.target.value || null })} /></Field>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                      Criteria {(['A', 'B', 'C', 'D'] as const).map((k) => <label key={k} className="flex items-center gap-0.5">{k}<Input className="!h-7 !w-14" type="number" min={0} max={8} aria-label={`${e.subject_name} criterion ${k}`} value={e.criteria[k] ?? ''} onChange={(x) => set(i, { criteria: { ...e.criteria, [k]: num(x.target.value, 8) } })} /></label>)}
                      {!crit && <span className="text-subtle">No criterion levels on the report — they are never derived from the overall grade.</span>}
                    </div>
                    {e.total !== null && e.max_total !== null && e.total > e.max_total && <div className="text-[12px] text-warn">The score is higher than its maximum.</div>}
                    <div className="grid sm:grid-cols-2 gap-2">
                      <Field label="Exam in your calendar"><Select value={e.exam_link} onChange={(x) => set(i, { exam_link: x.target.value })}><option value="">Not linked</option>{seasonExams.map((x) => <option key={x.id} value={x.id}>{x.title} · {x.date}</option>)}</Select></Field>
                      <Field label="For the semester" hint={e.contribution === 'none' && e.existing_assessment ? 'You already recorded a result for this exam — link it instead of adding a second one.' : undefined}>
                        <Select value={e.contribution} onChange={(x) => set(i, { contribution: x.target.value as Contribution })} aria-label={`${e.subject_name} contribution`}>
                          <option value="none">{CONTRIB_LABEL.none}</option>
                          <option value="new" disabled={!crit || !e.subject_id || !!e.existing_assessment}>{CONTRIB_LABEL.new}{!crit ? ' (needs criteria)' : e.existing_assessment ? ' (you already have a record)' : ''}</option>
                          <option value="link" disabled={!cands.length}>{CONTRIB_LABEL.link}</option>
                          <option value="update" disabled={!cands.length || !crit}>{CONTRIB_LABEL.update}</option>
                        </Select>
                      </Field>
                    </div>
                    {(e.contribution === 'link' || e.contribution === 'update') && <Field label="Your record"><Select value={e.existing_assessment} onChange={(x) => set(i, { existing_assessment: x.target.value })}><option value="">Choose…</option>{cands.map((a) => <option key={a.id} value={a.id}>{a.title} · {a.date} · {Object.entries(a.levels).filter(([, v]) => v !== null).map(([k, v]) => `${k}${v}`).join(' ')}</option>)}</Select></Field>}
                    {e.existing_assessment && e.contribution === 'none' && <Badge tone="warn">Possible duplicate of your record</Badge>}
                    <Input className="!h-8" placeholder="Teacher comment (optional)" value={e.comment} onChange={(x) => set(i, { comment: x.target.value })} />
                  </div>
                );
              })}
              <Button size="sm" variant="ghost" icon={Plus} onClick={() => setEntries([...entries, blank()])}>Add subject</Button>
            </div>
          </div>
          <div className="text-[12px] text-subtle flex items-start gap-1.5"><Info size={13} className="mt-0.5 shrink-0" /> {counted.length ? `${counted.length} result${counted.length === 1 ? '' : 's'} will count as ${sems.find((s) => s.id === semId)?.name ?? 'semester'} evidence, each in exactly one record.` : 'No result counts for the semester: the report is kept as official results only.'} Exam reports are never included in GPA.</div>
          <div className="flex justify-end gap-2">{!report && <Button onClick={() => setStage('setup')}>Start over</Button>}<Button variant="primary" icon={Check} disabled={!chosen.length || saving || !year} onClick={save} data-testid="save-exam-report">{saving ? 'Saving…' : 'Confirm and save'}</Button></div>
        </div>
      )}
    </div>
  );
}
