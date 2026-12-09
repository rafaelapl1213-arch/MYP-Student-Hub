import { useRef, useState } from 'react';
import { Upload, Loader2, AlertTriangle, Check } from 'lucide-react';
import { Button, Card, Checkbox, Field, Input, PageHeader, Select, Textarea, cx, useDialogs, Badge } from './ui';
import { api, db } from '../lib/api';
import { useNow, useSettings, useSubjects, useTable } from '../lib/store';
import { extractText, b64ToBytes, type LoadedDoc } from '../lib/docimport';
import { parseGradeText, matchExisting, type GradeDraft } from '../../shared/import/scan';
import { suggestPeriod } from '../../shared/periods';
import { CRITERIA } from '../../shared/schema';

type Row = GradeDraft & { include: boolean; period_id: string | null; action: 'new' | 'update' | 'skip'; match: ReturnType<typeof matchExisting> };

/**
 * Grades from a screenshot or photo: read on this device (free OCR), shown for review, saved only when the student
 * confirms. Missing criteria stay missing; summative/formative must be chosen when the page does not say.
 */
export function GradeImport({ onDone }: { onDone: () => void }) {
  const { active } = useSubjects();
  const { today } = useNow();
  const settings = useSettings();
  const assessments = useTable('assessments');
  const periods = useTable('academic_periods');
  const { toast, confirm } = useDialogs();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [pages, setPages] = useState<string[]>([]);
  const [text, setText] = useState('');
  const pref = settings.locale.date_format;

  const build = (drafts: GradeDraft[]): Row[] => drafts.map((g) => {
    const match = matchExisting(g, assessments as any);
    return { ...g, include: !match?.same, period_id: g.date ? suggestPeriod(periods, g.date)?.id ?? null : null, action: match ? (match.same ? 'skip' : 'skip') : 'new', match };
  });
  const run = async (doc: LoadedDoc) => {
    setBusy('Reading…');
    try {
      const r = await extractText(doc, (m) => setBusy(m));
      setPages(r.pages);
      setText(r.text);
      setRows(build(parseGradeText(r.text, active, today, pref)));
    } catch (e: any) {
      toast(e.message, 'danger');
    } finally {
      setBusy(null);
    }
  };
  const set = (i: number, p: Partial<Row>) => setRows((rs) => rs!.map((r, j) => {
    if (j !== i) return r;
    const n = { ...r, ...p };
    const match = matchExisting(n, assessments as any);
    return { ...n, match, action: p.action ?? (match ? (r.match?.id === match.id ? r.action : 'skip') : 'new') };
  }));
  const blank = (): Row => ({ key: String(Date.now()), subject_label: '', subject_id: null, subject_score: 0, title: '', date: today, levels: { A: null, B: null, C: null, D: null }, max_levels: { A: 8, B: 8, C: 8, D: 8 }, classification: null, feedback: '', issues: [], include: true, period_id: suggestPeriod(periods, today)?.id ?? null, action: 'new', match: null });
  const chosen = (rows ?? []).filter((r) => r.include && r.action !== 'skip');
  const problems = chosen.filter((r) => !r.subject_id || !r.classification || !r.date || !r.title.trim() || !CRITERIA.some((k) => r.levels[k] !== null));
  const save = async () => {
    if (problems.length) return toast(`${problems.length} row(s) still need a subject, title, date, summative/formative and at least one level`, 'danger');
    const updates = chosen.filter((r) => r.action === 'update');
    if (updates.length && !(await confirm({ title: `Update ${updates.length} existing record(s)?`, message: updates.map((r) => `${r.title}: ${r.match!.diff.join(', ')}`).join('\n'), confirmLabel: 'Update' }))) return;
    try {
      for (const r of chosen) {
        const data = { subject_id: r.subject_id!, title: r.title.trim(), date: r.date!, levels: r.levels, max_levels: r.max_levels, classification: r.classification!, kind: r.classification!, feedback: r.feedback, period_id: r.period_id, source: 'assessment' as const };
        if (r.action === 'update' && r.match) await db.update('assessments', r.match.id, data);
        else await db.create('assessments', data);
      }
      toast(`${chosen.length} grade(s) saved`);
      onDone();
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  const pickDesktop = async () => { const f: any = await api.files.pickDocument({ purpose: 'report' }); if (f) await run({ name: f.name, mime: f.mime, bytes: b64ToBytes(f.bytes), pages: [] }); };
  const pickWeb = async (file: File) => run({ name: file.name, mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()), pages: [] });
  return (
    <div>
      <PageHeader title="Import grades from a screenshot" subtitle="Read on this device with the free built-in OCR. Nothing is saved until you confirm." actions={<Button variant="ghost" onClick={onDone}>Cancel</Button>} />
      {busy ? (
        <Card><div className="py-14 text-center"><Loader2 className="animate-spin mx-auto mb-3 text-accent" /><div className="text-[13.5px]">{busy}</div></div></Card>
      ) : !rows ? (
        <Card>
          <div className="text-center py-10">
            <Upload size={28} className="mx-auto text-accent mb-3" />
            <div className="font-semibold">Choose a screenshot or photo of your grades</div>
            <div className="text-[13px] text-muted mt-1 mb-5">One or several assessments per image. PDF works too. Your file stays on this device.</div>
            <div className="flex justify-center gap-2 flex-wrap">
              {api.platform === 'desktop' ? <Button variant="primary" icon={Upload} onClick={pickDesktop}>Choose file…</Button> : <><input ref={fileRef} type="file" accept="image/*,.pdf" className="hidden" onChange={(e) => e.target.files?.[0] && pickWeb(e.target.files[0])} /><Button variant="primary" icon={Upload} onClick={() => fileRef.current?.click()}>Choose from Files, Photos or camera</Button></>}
              <Button onClick={() => (setRows([blank()]), setText(''))}>Enter manually instead</Button>
            </div>
            <div className="text-[12px] text-subtle mt-5 max-w-md mx-auto">No external AI is used. If the reader can’t find levels, you can type them next to the original.</div>
          </div>
        </Card>
      ) : (
        <div className="space-y-4">
          {!rows.length && <div className="rounded-xl border border-warn/30 bg-warn/[0.06] p-3 text-[12.5px]"><AlertTriangle size={14} className="inline text-warn" /> No criterion levels were found in this image. Nothing was guessed — add the rows yourself using the original shown here, or try a sharper screenshot.</div>}
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4">
            <Card title="Original">{pages.length ? <div className="overflow-auto max-h-[75vh] space-y-2">{pages.map((p, i) => <img key={i} src={p} alt={`Page ${i + 1}`} className="w-full" />)}</div> : <pre className="text-[11.5px] whitespace-pre-wrap max-h-[60vh] overflow-auto">{text || 'Entered manually.'}</pre>}</Card>
            <div className="space-y-3">
              {rows.map((r, i) => (
                <div key={r.key} className={cx('card p-3 space-y-2', !r.include && 'opacity-60')} data-testid="grade-import-row">
                  <div className="flex items-center gap-2">
                    <Checkbox checked={r.include} onChange={(v) => set(i, { include: v })} label="Include" />
                    {r.match && <Badge tone={r.match.same ? 'muted' : 'warn'}>{r.match.same ? 'Already saved' : 'Possible duplicate'}</Badge>}
                    <div className="ml-auto text-[11.5px] text-subtle">{r.subject_label && `Read as “${r.subject_label}”`}</div>
                  </div>
                  {r.match && !r.match.same && (
                    <div className="rounded-lg bg-warn/[0.06] border border-warn/30 px-2.5 py-1.5 text-[12px]">
                      Differs from a saved record: {r.match.diff.join('; ')}
                      <div className="flex gap-3 mt-1">{(['skip', 'update', 'new'] as const).map((a) => <label key={a} className="flex items-center gap-1"><input type="radio" checked={r.action === a} onChange={() => set(i, { action: a })} />{a === 'skip' ? 'Keep the saved one' : a === 'update' ? 'Update the saved one' : 'Save as a new record'}</label>)}</div>
                    </div>
                  )}
                  <div className="grid sm:grid-cols-2 gap-2">
                    <Field label="Subject"><Select value={r.subject_id ?? ''} onChange={(e) => set(i, { subject_id: e.target.value || null })} className={cx(!r.subject_id && '!border-warn')}><option value="">Choose…</option>{active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
                    <Field label="Title"><Input value={r.title} onChange={(e) => set(i, { title: e.target.value })} /></Field>
                    <Field label="Date"><Input type="date" value={r.date ?? ''} onChange={(e) => set(i, { date: e.target.value || null, period_id: e.target.value ? suggestPeriod(periods, e.target.value)?.id ?? r.period_id : r.period_id })} /></Field>
                    <Field label="Summative or formative?"><Select value={r.classification ?? ''} onChange={(e) => set(i, { classification: (e.target.value || null) as any })} className={cx(!r.classification && '!border-warn')}><option value="">Choose…</option><option value="summative">Summative</option><option value="formative">Formative</option></Select></Field>
                    <Field label="Period"><Select value={r.period_id ?? ''} onChange={(e) => set(i, { period_id: e.target.value || null })}><option value="">—</option>{periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
                  </div>
                  <div className="flex flex-wrap gap-2 items-end">
                    {CRITERIA.map((k) => (
                      <label key={k} className="text-[12px] text-muted flex items-center gap-1">{k}
                        <Input className="!h-8 !w-14" type="number" min={0} max={r.max_levels[k]} aria-label={`Criterion ${k} level`} value={r.levels[k] ?? ''} placeholder="—" onChange={(e) => set(i, { levels: { ...r.levels, [k]: e.target.value === '' ? null : Math.max(0, Math.min(r.max_levels[k], Math.round(+e.target.value))) } })} />
                        /<Input className="!h-8 !w-12" type="number" min={1} max={8} aria-label={`Criterion ${k} maximum`} value={r.max_levels[k]} onChange={(e) => set(i, { max_levels: { ...r.max_levels, [k]: Math.max(1, Math.min(8, Math.round(+e.target.value) || 8)) } })} />
                      </label>
                    ))}
                  </div>
                  <Field label="Feedback"><Textarea rows={2} value={r.feedback} onChange={(e) => set(i, { feedback: e.target.value })} /></Field>
                  {r.issues.length > 0 && <div className="text-[11.5px] text-warn">{r.issues.join(' · ')}</div>}
                </div>
              ))}
              <Button size="sm" variant="ghost" onClick={() => setRows([...rows, blank()])}>Add a row</Button>
            </div>
          </div>
          <div className="flex justify-end gap-2 items-center">
            <span className="text-[12px] text-muted mr-auto">Empty criteria are saved as not assessed, never as 0.</span>
            <Button onClick={() => setRows(null)}>Start over</Button>
            <Button variant="primary" icon={Check} disabled={!chosen.length} onClick={save}>Save {chosen.length} grade(s)</Button>
          </div>
        </div>
      )}
    </div>
  );
}
