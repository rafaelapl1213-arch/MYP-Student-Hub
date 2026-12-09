import { useMemo, useRef, useState } from 'react';
import { Upload, Loader2, AlertTriangle, Check, CalendarRange, Eye, Pencil, FileUp, Ban, Plus, Trash2, Coffee, Utensils, BookOpen, LogOut, Circle, ClipboardCheck } from 'lucide-react';
import { Badge, Button, Card, Checkbox, Field, Input, PageHeader, Select, Segmented, cx, useDialogs } from './ui';
import { api } from '../lib/api';
import { useNow, useSettings, useSubjects, useTable, useYear } from '../lib/store';
import { extractText, b64ToBytes, type LoadedDoc } from '../lib/docimport';
import { parseSeasonText, itemRange, SEASON_ITEM_LABEL, seasonDay, type SeasonItemKind } from '../../shared/examseason';
import { EXAM_ITEM_KINDS, type AcademicPeriod, type ExamScheduleItem } from '../../shared/schema';
import { yearSemesters, semesterFor } from '../../shared/semesters';
import { timeToMinutes } from '../../shared/dates';

interface Row { key: string; include: boolean; date: string; start: string | null; end: string | null; kind: SeasonItemKind; label: string; subject_id: string | null; room: string; instructions: string; issues: string[]; exam_id: string | null; link: string }

const KIND_ICON: Record<SeasonItemKind, any> = { exam: ClipboardCheck, break: Coffee, lunch: Utensils, revision: BookOpen, free: Circle, dismissal: LogOut, other: Circle };

/** One day of a season's own schedule (exams, breaks, lunch, revision…), never mixed with lesson periods. */
export function SeasonDayList({ season, date, compact }: { season: AcademicPeriod; date: string; compact?: boolean }) {
  const { get } = useSubjects();
  const items = seasonDay(season, date);
  if (!items.length) return <div className="text-muted text-[12.5px]">No exams on this day.{(season.display_mode ?? 'replace') === 'replace' ? ' Lessons are not shown during the examination season.' : ''}</div>;
  return (
    <div className={cx('space-y-1', compact ? 'text-[12px]' : 'text-[13px]')} data-testid="season-day">
      {items.map((i) => {
        const Icon = KIND_ICON[i.kind];
        return (
          <div key={i.id} className={cx('flex items-start gap-2 rounded-md px-2 py-1', i.kind === 'exam' ? 'bg-panel border border-line' : 'text-muted')} data-kind={i.kind}>
            <Icon size={13} className="mt-0.5 shrink-0" aria-hidden />
            <span className="tabular w-[86px] shrink-0">{i.start ? `${i.start}${i.end ? `–${i.end}` : ''}` : i.kind === 'free' ? 'All day' : 'Time not set'}</span>
            <span className="min-w-0 text-left"><span className={cx(i.kind === 'exam' && 'font-medium text-ink')}>{i.label || SEASON_ITEM_LABEL[i.kind]}</span>{i.kind === 'exam' && i.subject_id && get(i.subject_id) && i.label !== get(i.subject_id)!.name && <span className="text-muted"> · {get(i.subject_id)!.name}</span>}{i.room && <span className="text-muted"> · {i.room}</span>}</span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Import or edit an examination season: read the document, review every row next to the original (nothing is saved
 * before that), then choose the season's dates, semester, display and rotation. Saved in one transaction.
 */
export function ExamSeasonImport({ season, startAt = 'upload', onDone }: { season?: AcademicPeriod | null; startAt?: 'upload' | 'review'; onDone: () => void }) {
  const { active, get } = useSubjects();
  const { today } = useNow();
  const { year } = useYear();
  const settings = useSettings();
  const periods = useTable('academic_periods');
  const exams = useTable('exams');
  const assignments = useTable('assignments');
  const { toast } = useDialogs();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fromSeason = (): Row[] => (season?.schedule_items ?? []).map((i) => ({ key: i.id, include: true, date: i.date, start: i.start, end: i.end, kind: i.kind, label: i.label, subject_id: i.subject_id, room: i.room, instructions: exams.find((e) => e.id === i.exam_id)?.instructions ?? '', issues: [], exam_id: i.exam_id, link: exams.find((e) => e.id === i.exam_id)?.assignment_id ?? '' }));
  const [rows, setRows] = useState<Row[] | null>(season && startAt === 'review' ? fromSeason() : null);
  const [pages, setPages] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [resourceId, setResourceId] = useState<string | null>(season?.resource_id ?? null);
  const sems = year ? yearSemesters(periods.filter((p) => p.academic_year_id === year.id), year.id) : [];
  const [meta, setMeta] = useState({ name: season?.name ?? 'Examinations', start: season?.start_date ?? '', end: season?.end_date ?? '', parent: season?.parent_id ?? '', display: (season?.display_mode ?? 'replace') as 'replace' | 'alongside', rotation: (season?.rotation ?? 'pause') as 'pause' | 'continue' });
  const [saving, setSaving] = useState(false);

  const candidates = (r: Row) => assignments.filter((a) => !a.archived && a.due_date === r.date && (!r.subject_id || a.subject_id === r.subject_id) && (a.item_type ?? 'assessment') !== 'task');
  const existingExam = (r: Row) => (r.kind === 'exam' ? exams.find((e) => e.id !== r.exam_id && e.date === r.date && (!e.season_id || e.season_id === season?.id) && ((r.subject_id && e.subject_id === r.subject_id) || e.title.toLowerCase() === r.label.toLowerCase())) ?? null : null);
  const run = async (doc: LoadedDoc) => {
    setBusy('Reading…');
    try {
      const r = await extractText(doc, (m) => setBusy(m));
      setPages(r.pages);
      setText(r.text);
      const drafts = parseSeasonText(r.text, active, today, settings.locale.date_format);
      const rs: Row[] = drafts.map((d) => ({ key: d.key, include: true, date: d.date ?? '', start: d.start, end: d.end, kind: d.kind, label: d.title, subject_id: d.subject_id, room: d.room, instructions: d.instructions, issues: d.issues, exam_id: null, link: '' }));
      for (const x of rs) { const c = candidates(x); if (x.kind === 'exam' && c.length === 1) x.link = c[0].id; }
      setRows(rs);
      const range = itemRange(rs);
      if (range) setMeta((m) => ({ ...m, start: m.start && season ? m.start : range.start, end: m.end && season ? m.end : range.end, parent: m.parent || (year ? semesterFor({ date: range.start }, year, periods) ?? '' : '') }));
    } catch (e: any) {
      toast(e.message, 'danger');
    } finally {
      setBusy(null);
    }
  };
  const set = (i: number, p: Partial<Row>) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const chosen = (rows ?? []).filter((r) => r.include);
  const range = itemRange(chosen.map((r) => ({ date: r.date || null })));
  const start = meta.start || range?.start || '';
  const end = meta.end || range?.end || '';
  const problems = [
    ...chosen.filter((r) => !r.date).map((r) => `“${r.label || SEASON_ITEM_LABEL[r.kind]}” needs a date`),
    ...chosen.filter((r) => r.kind === 'exam' && !r.label.trim()).map(() => 'An exam needs a title'),
    ...chosen.filter((r) => r.date && start && end && (r.date < start || r.date > end)).map((r) => `“${r.label}” (${r.date}) is outside the season dates`),
    ...chosen.filter((r) => r.start && r.end && timeToMinutes(r.end) <= timeToMinutes(r.start)).map((r) => `“${r.label}” ends before it starts`),
    ...(!start || !end ? ['Choose the season’s start and end dates'] : end < start ? ['The season ends before it starts'] : []),
  ];
  const save = async () => {
    if (!year) return;
    if (problems.length) return toast(problems[0], 'danger');
    setSaving(true);
    try {
      const r: any = await api.seasons.save({ id: season?.id ?? null, academic_year_id: year.id, name: meta.name, start_date: start, end_date: end, parent_id: meta.parent || null, display_mode: meta.display, rotation: meta.rotation, resource_id: resourceId, items: chosen.map((x) => ({ date: x.date, start: x.start, end: x.end, kind: x.kind, label: x.label.trim() || SEASON_ITEM_LABEL[x.kind], subject_id: x.kind === 'exam' ? x.subject_id : null, room: x.room, instructions: x.instructions, exam_id: x.exam_id, link_assignment: x.kind === 'exam' ? x.link || null : null })) });
      toast(`${r.season.name} saved — ${r.created} new exam${r.created === 1 ? '' : 's'}${r.linked ? `, ${r.linked} linked to existing` : ''}`);
      onDone();
    } catch (e: any) {
      toast(e.message, 'danger');
    } finally {
      setSaving(false);
    }
  };
  const blank = (): Row => ({ key: String(Date.now()), include: true, date: start || today, start: null, end: null, kind: 'exam', label: '', subject_id: null, room: '', instructions: '', issues: [], exam_id: null, link: '' });
  const pickDesktop = async () => { const f: any = await api.files.pickDocument({ purpose: 'timetable' }); if (f) { setResourceId(f.resource_id); await run({ name: f.name, mime: f.mime, bytes: b64ToBytes(f.bytes), pages: [] }); } };
  const pickWeb = async (file: File) => { const bytes = new Uint8Array(await file.arrayBuffer()); const r: any = await (api.files as any).storeDocument?.({ purpose: 'timetable', name: file.name, mime: file.type, bytes }); if (r) setResourceId(r.resource_id); await run({ name: file.name, mime: file.type, bytes, pages: [] }); };
  const byDate = useMemo(() => [...new Set(chosen.map((r) => r.date).filter(Boolean))].sort(), [chosen]);

  return (
    <div data-testid="season-import">
      <PageHeader title={season ? `Edit ${season.name}` : 'Import exam timetable'} subtitle="Read on this device. Your Week A/B timetables are never changed; after the season the normal timetable returns by itself." actions={<Button variant="ghost" onClick={onDone}>Cancel</Button>} />
      {busy ? (
        <Card><div className="py-14 text-center"><Loader2 className="animate-spin mx-auto mb-3 text-accent" /><div className="text-[13.5px]">{busy}</div></div></Card>
      ) : !rows ? (
        <Card>
          <div className="text-center py-10">
            <Upload size={28} className="mx-auto text-accent mb-3" />
            <div className="font-semibold">{season ? 'Choose the new document' : 'Choose the exam timetable'}</div>
            <div className="text-[13px] text-muted mt-1 mb-5">PDF, photo or screenshot — several pages and weeks are fine. The original is kept privately.</div>
            <div className="flex justify-center gap-2 flex-wrap">
              {api.platform === 'desktop' ? <Button variant="primary" icon={Upload} onClick={pickDesktop}>Choose file…</Button> : <><input ref={fileRef} type="file" accept="image/*,.pdf" className="hidden" onChange={(e) => e.target.files?.[0] && pickWeb(e.target.files[0])} data-testid="season-file" /><Button variant="primary" icon={Upload} onClick={() => fileRef.current?.click()}>Choose from Files, Photos or camera</Button></>}
              <Button onClick={() => setRows(season ? fromSeason() : [blank()])}>{season ? 'Edit without a new document' : 'Enter manually instead'}</Button>
            </div>
          </div>
        </Card>
      ) : (
        <div className="space-y-4">
          {!rows.length && <div className="rounded-xl border border-warn/30 bg-warn/[0.06] p-3 text-[12.5px]"><AlertTriangle size={14} className="inline text-warn" /> Nothing with a date or time was found. Add the rows yourself next to the original — times are never guessed.</div>}
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4">
            <Card title="Original">{pages.length ? <div className="overflow-auto max-h-[75vh] space-y-2">{pages.map((p, i) => <img key={i} src={p} alt={`Page ${i + 1}`} className="w-full" />)}</div> : <pre className="text-[11.5px] whitespace-pre-wrap max-h-[60vh] overflow-auto">{text || (season ? 'Editing the saved schedule.' : 'Entered manually.')}</pre>}</Card>
            <div className="space-y-2" data-testid="season-rows">
              {rows.map((r, i) => {
                const dup = existingExam(r);
                return (
                  <div key={r.key} className={cx('card p-3 space-y-2', !r.include && 'opacity-60')} data-testid="season-row" data-kind={r.kind}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Checkbox checked={r.include} onChange={(v) => set(i, { include: v })} label="Include" />
                      <Select className="!w-40 !h-7 text-[12.5px]" value={r.kind} onChange={(e) => set(i, { kind: e.target.value as SeasonItemKind })} aria-label="Type">{EXAM_ITEM_KINDS.map((k) => <option key={k} value={k}>{SEASON_ITEM_LABEL[k]}</option>)}</Select>
                      {dup && <Badge tone="muted">Links to your existing “{dup.title}”</Badge>}
                      {r.issues.length > 0 && <span className="text-[11.5px] text-warn ml-auto">{r.issues.join(' · ')}</span>}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <Field label="Date"><Input type="date" value={r.date} onChange={(e) => set(i, { date: e.target.value })} /></Field>
                      <Field label="Start"><Input type="time" value={r.start ?? ''} onChange={(e) => set(i, { start: e.target.value || null })} /></Field>
                      <Field label="End"><Input type="time" value={r.end ?? ''} onChange={(e) => set(i, { end: e.target.value || null })} /></Field>
                      <Field label="Room"><Input value={r.room} onChange={(e) => set(i, { room: e.target.value })} /></Field>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2">
                      <Field label="Title"><Input value={r.label} onChange={(e) => set(i, { label: e.target.value })} aria-label="Title" /></Field>
                      {r.kind === 'exam' && <Field label="Subject"><Select value={r.subject_id ?? ''} onChange={(e) => set(i, { subject_id: e.target.value || null })}><option value="">—</option>{active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>}
                    </div>
                    {r.kind === 'exam' && candidates(r).length > 0 && <Field label="Link to an existing assessment" hint="Avoids showing the same exam twice."><Select value={r.link} onChange={(e) => set(i, { link: e.target.value })}><option value="">Don’t link</option>{candidates(r).map((a) => <option key={a.id} value={a.id}>{a.title}{get(a.subject_id) ? ` · ${get(a.subject_id)!.name}` : ''}</option>)}</Select></Field>}
                    <div className="flex justify-end"><Button size="sm" variant="ghost" icon={Trash2} onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove row</Button></div>
                  </div>
                );
              })}
              <Button size="sm" variant="ghost" icon={Plus} onClick={() => setRows([...rows, blank()])}>Add a row</Button>
            </div>
          </div>
          <Card title="Examination season" icon={CalendarRange}>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <Field label="Name"><Input value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} aria-label="Season name" /></Field>
              <Field label="First day"><Input type="date" value={start} onChange={(e) => setMeta({ ...meta, start: e.target.value })} aria-label="Season start" /></Field>
              <Field label="Last day"><Input type="date" value={end} onChange={(e) => setMeta({ ...meta, end: e.target.value })} aria-label="Season end" /></Field>
              <Field label="Semester"><Select value={meta.parent} onChange={(e) => setMeta({ ...meta, parent: e.target.value })} aria-label="Semester"><option value="">Not set</option>{sems.map((s) => <option key={s.id} value={s.id}>{s.name}{s.status === 'planned' ? ' (not started)' : ''}</option>)}</Select></Field>
            </div>
            <div className="mt-3 flex flex-wrap gap-6">
              <div><span className="label">During the season the timetable shows</span><Segmented value={meta.display} onChange={(v) => setMeta({ ...meta, display: v })} options={[{ value: 'replace', label: 'The exam schedule instead of lessons' }, { value: 'alongside', label: 'Exams alongside lessons' }]} /></div>
              <div><span className="label">Week A/B rotation</span><Segmented value={meta.rotation} onChange={(v) => setMeta({ ...meta, rotation: v })} options={[{ value: 'pause', label: 'Interrupt during the season' }, { value: 'continue', label: 'Keep counting' }]} /></div>
            </div>
            <div className="text-[12px] text-subtle mt-2">{start && end ? `From ${start} to ${end}${byDate.length ? ` (${byDate.length} day${byDate.length === 1 ? '' : 's'} with entries)` : ''}. ` : ''}{resourceId ? 'The original document is kept with the season. ' : ''}The day after the season the normal Week {meta.rotation === 'pause' ? 'A/B timetable continues where it stopped' : 'A/B timetable returns, counting the weeks in between'}.</div>
            {problems.length > 0 && <div className="text-[12.5px] text-warn mt-2 flex items-start gap-1.5"><AlertTriangle size={14} className="mt-0.5" />{problems.slice(0, 3).join(' · ')}</div>}
          </Card>
          <div className="flex justify-end gap-2"><Button onClick={() => setRows(null)}>{season ? 'Choose a new document' : 'Start over'}</Button><Button variant="primary" icon={Check} disabled={!chosen.length || saving || !year} onClick={save} data-testid="save-season">{saving ? 'Saving…' : season ? 'Save changes' : `Save season (${chosen.filter((r) => r.kind === 'exam').length} exam${chosen.filter((r) => r.kind === 'exam').length === 1 ? '' : 's'})`}</Button></div>
        </div>
      )}
    </div>
  );
}

/** Seasons of the year: preview, edit, replace document, cancel. Cancelled seasons stay listed as history. */
export function SeasonList({ onEdit }: { onEdit: (s: AcademicPeriod, startAt: 'upload' | 'review') => void }) {
  const periods = useTable('academic_periods');
  const { today } = useNow();
  const { readOnly } = useYear();
  const { confirm, toast } = useDialogs();
  const [preview, setPreview] = useState<string | null>(null);
  const seasons = periods.filter((p) => p.kind === 'exam_season').sort((a, b) => a.start_date.localeCompare(b.start_date));
  if (!seasons.length) return null;
  const state = (s: AcademicPeriod) => (s.status === 'cancelled' ? 'Cancelled' : s.end_date < today ? 'Finished' : s.start_date <= today ? 'Now' : 'Upcoming');
  return (
    <div className="card px-3 py-2.5 mb-3" data-testid="season-list">
      <div className="section-title mb-1.5">Examination seasons</div>
      <div className="space-y-1.5">
        {seasons.map((s) => {
          const st = state(s);
          const days = [...new Set(s.schedule_items.map((i) => i.date))].sort();
          return (
            <div key={s.id} className={cx('text-[13px]', st === 'Cancelled' && 'opacity-60')} data-season={s.name}>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium">{s.name}</span>
                <Badge tone={st === 'Now' ? 'accent' : 'muted'}>{st}</Badge>
                <span className="text-muted tabular text-[12px]">{s.start_date} → {s.end_date}</span>
                <span className="text-subtle text-[12px]">{(s.display_mode ?? 'replace') === 'replace' ? 'replaces lessons' : 'alongside lessons'} · rotation {(s.rotation ?? 'pause') === 'pause' ? 'interrupted' : 'continues'}</span>
                <div className="ml-auto flex flex-wrap gap-1">
                  <Button size="sm" variant="ghost" icon={Eye} onClick={() => setPreview(preview === s.id ? null : s.id)} aria-expanded={preview === s.id}>Preview</Button>
                  {!readOnly && st !== 'Cancelled' && <>
                    <Button size="sm" variant="ghost" icon={Pencil} onClick={() => onEdit(s, 'review')}>Edit</Button>
                    <Button size="sm" variant="ghost" icon={FileUp} onClick={() => onEdit(s, 'upload')}>Replace document</Button>
                    <Button size="sm" variant="ghost" icon={Ban} onClick={async () => {
                      if (!(await confirm({ title: `Cancel ${s.name}?`, message: 'Lessons show again on these dates. Its exams stay in your calendar (delete them individually if they are not happening). The season stays listed as cancelled.', confirmLabel: 'Cancel season' }))) return;
                      await api.seasons.cancel(s.id, false);
                      toast(`${s.name} cancelled — lessons are back on those dates`);
                    }}>Cancel</Button>
                  </>}
                </div>
              </div>
              {preview === s.id && (
                <div className="mt-2 grid sm:grid-cols-2 lg:grid-cols-3 gap-2" data-testid="season-preview">
                  {days.length ? days.map((d) => <div key={d} className="rounded-lg border border-line p-2"><div className="text-[12px] font-semibold mb-1">{d}</div><SeasonDayList season={s} date={d} compact /></div>) : <div className="text-muted text-[12.5px]">No schedule rows saved.</div>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
