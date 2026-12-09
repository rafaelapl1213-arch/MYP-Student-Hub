import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, Pin, Trash2, NotebookPen, FolderOpen, FileText, Link2, Upload, Sparkles, Eye, Pencil, Columns2, ExternalLink, File } from 'lucide-react';
import { Button, Empty, Input, PageHeader, Segmented, Select, useDialogs, cx, SubjectDot, IconButton, Modal, Field, Badge } from '../components/ui';
import { SubjectSelect } from '../components/editors';
import { useNav } from '../lib/nav';
import { useSubjects, useTable, useNow } from '../lib/store';
import { api, db } from '../lib/api';
import { Markdown } from '../components/Markdown';
import { fileSize, fmtTs } from '../lib/format';
import { useAiStatus, aiOnce, parseJsonArray } from '../lib/ai';
import type { Note } from '../../shared/schema';

export function Notes() {
  const { route } = useNav();
  const [tab, setTab] = useState<'notes' | 'resources'>(route.params.tab === 'resources' ? 'resources' : 'notes');
  return (
    <div>
      <PageHeader title="Notes & resources" subtitle="Your local notebook and study files. Everything is stored on this Mac." actions={<Segmented value={tab} onChange={setTab} options={[{ value: 'notes', label: 'Notes', icon: NotebookPen }, { value: 'resources', label: 'Files & links', icon: FolderOpen }]} />} />
      {tab === 'notes' ? <NotesTab /> : <Resources />}
    </div>
  );
}

function NotesTab() {
  const { route } = useNav();
  const notes = useTable('notes');
  const assignments = useTable('assignments');
  const { get, active } = useSubjects();
  const { confirm, toast } = useDialogs();
  const { today } = useNow();
  const ai = useAiStatus();
  const [q, setQ] = useState('');
  const [subject, setSubject] = useState(route.params.subject ?? '');
  const [sel, setSel] = useState<string | null>(route.params.id ?? null);
  const [mode, setMode] = useState<'edit' | 'split' | 'preview'>('split');
  const [draft, setDraft] = useState<Note | null>(null);
  const [tag, setTag] = useState('');
  const [aiOut, setAiOut] = useState<{ title: string; text: string; busy: boolean } | null>(null);
  const saveTimer = useRef<any>(null);

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return notes
      .filter((n) => (!subject || n.subject_id === subject) && (!t || (n.title + ' ' + n.content + ' ' + n.tags.join(' ')).toLowerCase().includes(t)))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at.localeCompare(a.updated_at));
  }, [notes, q, subject]);

  useEffect(() => {
    if (route.params.new) create();
  }, [route.params.new]);
  useEffect(() => {
    const n = notes.find((x) => x.id === sel);
    if (n && (!draft || draft.id !== n.id)) setDraft(n);
    if (!n && sel === null && draft) setDraft(null);
  }, [sel, notes]);

  const create = async () => {
    const n = await db.create('notes', { title: 'Untitled note', subject_id: subject || null, content: '' });
    setSel(n.id);
    setDraft(n);
    setMode('edit');
  };
  const persist = (n: Note) => {
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => db.update('notes', n.id, { title: n.title.trim() || 'Untitled note', content: n.content, subject_id: n.subject_id, assignment_id: n.assignment_id, tags: n.tags, pinned: n.pinned }).catch((e) => toast(e.message, 'danger')), 500);
  };
  const change = (p: Partial<Note>) => {
    if (!draft) return;
    const n = { ...draft, ...p };
    setDraft(n);
    persist(n);
  };
  useEffect(() => () => clearTimeout(saveTimer.current), []);

  const summarise = async () => {
    if (!draft) return;
    setAiOut({ title: 'Summary', text: '', busy: true });
    try {
      const r = await aiOnce(`Summarise these study notes as concise bullet points for revision. Keep key terms and definitions.\n\n${draft.content.slice(0, 15000)}`);
      setAiOut({ title: 'Summary', text: r, busy: false });
    } catch (e: any) {
      toast(e.message, 'danger');
      setAiOut(null);
    }
  };
  const toCards = async () => {
    if (!draft) return;
    setAiOut({ title: 'Flashcards', text: '', busy: true });
    try {
      const r = await aiOnce(`Create 8 flashcards from these notes. Reply ONLY with a JSON array of {"front": string, "back": string}.\n\n${draft.content.slice(0, 15000)}`);
      const cards = parseJsonArray<{ front: string; back: string }>(r).filter((c) => c?.front && c?.back);
      const deck = await db.create('decks', { name: `From note: ${draft.title}`.slice(0, 120), subject_id: draft.subject_id });
      await db.createMany('flashcards', cards.map((c) => ({ deck_id: deck.id, front: String(c.front).slice(0, 5000), back: String(c.back).slice(0, 5000), due: today })));
      setAiOut(null);
      toast(`Created a deck with ${cards.length} cards in Revision → Flashcards. Check them for accuracy.`, 'info');
    } catch (e: any) {
      toast(e.message, 'danger');
      setAiOut(null);
    }
  };

  return (
    <div className="grid grid-cols-12 gap-4" style={{ minHeight: 'calc(100vh - 200px)' }}>
      <div className="col-span-4 flex flex-col gap-2">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
            <Input className="!pl-8" placeholder="Search notes" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search notes" />
          </div>
          <Button variant="primary" icon={Plus} onClick={create} aria-label="New note" />
        </div>
        <Select value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Filter by subject">
          <option value="">All subjects</option>
          {active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        <div className="card flex-1 p-1.5 overflow-y-auto">
          {list.map((n) => (
            <button key={n.id} onClick={() => setSel(n.id)} className={cx('w-full text-left px-3 py-2.5 rounded-lg', sel === n.id ? 'bg-accent-soft' : 'hover:bg-hover')}>
              <div className="flex items-center gap-1.5">
                {n.pinned && <Pin size={11} className="text-accent shrink-0" />}
                <span className="font-medium text-[13px] truncate">{n.title}</span>
              </div>
              <div className="text-[12px] text-muted truncate mt-0.5">{n.content.replace(/[#*_>`-]/g, '').slice(0, 90) || 'Empty note'}</div>
              <div className="flex items-center gap-1.5 text-[11px] text-subtle mt-1">
                {get(n.subject_id) && <><SubjectDot color={get(n.subject_id)!.color} size={6} />{get(n.subject_id)!.name} ·</>}
                {fmtTs(n.updated_at)}
              </div>
            </button>
          ))}
          {!list.length && <Empty compact icon={NotebookPen} title={notes.length ? 'No matching notes' : 'No notes yet'} action={!notes.length && <Button size="sm" icon={Plus} onClick={create}>New note</Button>} />}
        </div>
      </div>
      <div className="col-span-8">
        {draft ? (
          <div className="card h-full flex flex-col">
            <div className="flex items-center gap-2 px-4 pt-3 pb-2 border-b border-line flex-wrap">
              <Segmented size="sm" value={mode} onChange={setMode} options={[{ value: 'edit', label: 'Write', icon: Pencil }, { value: 'split', label: 'Split', icon: Columns2 }, { value: 'preview', label: 'Preview', icon: Eye }]} />
              <SubjectSelect className="!w-40 !h-7 text-[12.5px]" value={draft.subject_id} onChange={(v) => change({ subject_id: v })} />
              <Select className="!w-48 !h-7 text-[12.5px]" value={draft.assignment_id ?? ''} onChange={(e) => change({ assignment_id: e.target.value || null })} aria-label="Linked assignment">
                <option value="">Not linked to an assignment</option>
                {assignments.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
              </Select>
              <div className="ml-auto flex items-center">
                {ai.ready && <><Button size="sm" variant="ghost" icon={Sparkles} onClick={summarise}>Summarise</Button><Button size="sm" variant="ghost" icon={Sparkles} onClick={toCards}>Make flashcards</Button></>}
                <IconButton icon={Pin} label={draft.pinned ? 'Unpin' : 'Pin'} className={draft.pinned ? '!text-accent' : ''} onClick={() => change({ pinned: !draft.pinned })} />
                <IconButton icon={Trash2} label="Delete note" onClick={async () => { if (await confirm({ title: 'Delete note?', message: `“${draft.title}” will be permanently deleted.`, danger: true, confirmLabel: 'Delete' })) { await db.remove('notes', draft.id); setSel(null); setDraft(null); } }} />
              </div>
            </div>
            <div className="px-5 pt-4">
              <input value={draft.title} onChange={(e) => change({ title: e.target.value })} className="w-full bg-transparent text-[22px] font-semibold tracking-tight outline-none" aria-label="Note title" maxLength={200} />
              <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                {draft.tags.map((t) => <Badge key={t} tone="accent">#{t}<button className="ml-0.5 opacity-60 hover:opacity-100" aria-label={`Remove tag ${t}`} onClick={() => change({ tags: draft.tags.filter((x) => x !== t) })}>×</button></Badge>)}
                <form onSubmit={(e) => (e.preventDefault(), tag.trim() && !draft.tags.includes(tag.trim()) && change({ tags: [...draft.tags, tag.trim().replace(/^#/, '').slice(0, 40)] }), setTag(''))}>
                  <input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="+ tag" className="bg-transparent text-[12px] outline-none w-20 text-muted" aria-label="Add tag" />
                </form>
              </div>
            </div>
            <div className={cx('flex-1 grid gap-0 min-h-[420px] mt-3', mode === 'split' ? 'grid-cols-2' : 'grid-cols-1')}>
              {mode !== 'preview' && <textarea value={draft.content} onChange={(e) => change({ content: e.target.value })} className="w-full h-full resize-none bg-transparent outline-none px-5 pb-5 font-mono text-[13px] leading-relaxed border-r border-line" placeholder={'# Heading\n\nWrite in **Markdown**: lists, tables, `code`, > quotes…'} aria-label="Note content" />}
              {mode !== 'edit' && <div className="px-5 pb-5 overflow-y-auto"><Markdown text={draft.content || '*Nothing to preview yet.*'} /></div>}
            </div>
            <div className="px-5 py-2 border-t border-line text-[11.5px] text-subtle">Saved automatically · {draft.content.split(/\s+/).filter(Boolean).length} words</div>
          </div>
        ) : (
          <div className="card h-full flex items-center justify-center"><Empty icon={NotebookPen} title="Select or create a note" action={<Button icon={Plus} variant="primary" onClick={create}>New note</Button>}>Notes support Markdown and can be linked to subjects and assignments.</Empty></div>
        )}
      </div>
      <Modal open={!!aiOut} onClose={() => setAiOut(null)} title={aiOut?.title ?? ''} description="Generated by your local model from this note. Check it against your notes." width={620}
        footer={aiOut?.text ? <><Button onClick={() => setAiOut(null)}>Close</Button><Button variant="primary" onClick={() => { change({ content: draft!.content + `\n\n## Summary\n${aiOut.text}` }); setAiOut(null); }}>Append to note</Button></> : undefined}>
        {aiOut?.busy ? <div className="text-[13px] text-muted">Running on your Mac… this can take a little while on smaller machines.</div> : <Markdown text={aiOut?.text ?? ''} />}
      </Modal>
    </div>
  );
}

function Resources() {
  const resources = useTable('resources');
  const { get, active } = useSubjects();
  const { confirm, toast } = useDialogs();
  const [subject, setSubject] = useState('');
  const [link, setLink] = useState<{ title: string; url: string; subject_id: string | null } | null>(null);
  const list = resources.filter((r) => !subject || r.subject_id === subject).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const importFiles = async (pdfOnly = false) => {
    try {
      const r: any[] = await api.files.import({ subject_id: subject || null, pdfOnly });
      if (r.length) toast(`Imported ${r.length} file${r.length === 1 ? '' : 's'}`);
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  return (
    <div>
      <div className="flex gap-2 mb-4 flex-wrap">
        <Select className="!w-48" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Filter by subject">
          <option value="">All subjects</option>
          {active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        <Button icon={Upload} variant="primary" onClick={() => importFiles(true)}>Import PDFs</Button>
        <Button icon={Upload} onClick={() => importFiles(false)}>Import any file</Button>
        <Button icon={Link2} onClick={() => setLink({ title: '', url: '', subject_id: subject || null })}>Add link</Button>
        <Button icon={FolderOpen} variant="ghost" onClick={() => api.app.openFolder('resources')}>Open Resources folder</Button>
      </div>
      {list.length ? (
        <div className="grid grid-cols-3 gap-3">
          {list.map((r) => (
            <div key={r.id} className="card p-3.5 flex gap-3 group">
              <div className="h-10 w-10 rounded-lg bg-accent-soft text-accent flex items-center justify-center shrink-0">{r.kind === 'link' ? <Link2 size={18} /> : r.mime === 'application/pdf' ? <FileText size={18} /> : <File size={18} />}</div>
              <div className="flex-1 min-w-0">
                <button className="font-medium text-[13px] truncate block w-full text-left hover:text-accent" onClick={() => api.files.open(r.id).catch((e: any) => toast(e.message, 'danger'))} title={r.kind === 'link' ? r.url : r.original_name}>{r.title}</button>
                <div className="text-[11.5px] text-muted truncate">{r.kind === 'link' ? r.url : `${r.original_name} · ${fileSize(r.size)}`}</div>
                <div className="text-[11.5px] text-subtle flex items-center gap-1 mt-0.5">{get(r.subject_id) ? <><SubjectDot color={get(r.subject_id)!.color} size={6} />{get(r.subject_id)!.name}</> : 'No subject'}</div>
              </div>
              <div className="flex flex-col opacity-0 group-hover:opacity-100">
                <IconButton icon={r.kind === 'link' ? ExternalLink : FolderOpen} label={r.kind === 'link' ? 'Open link' : 'Show in Finder'} onClick={() => api.files.open(r.id, r.kind !== 'link')} />
                <IconButton icon={Trash2} label="Delete" onClick={async () => (await confirm({ title: 'Delete resource?', message: r.kind === 'file' ? 'The copy stored inside MYP Student Hub will be deleted. Your original file elsewhere is not touched.' : 'The link will be removed.', danger: true, confirmLabel: 'Delete' })) && db.remove('resources', r.id)} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="card"><Empty icon={FolderOpen} title="No study resources yet">Import PDFs, worksheets and slides. Files are copied into the app's private folder so they stay available offline.</Empty></div>
      )}
      <Modal open={!!link} onClose={() => setLink(null)} title="Add a link" width={460} footer={<><Button onClick={() => setLink(null)}>Cancel</Button><Button variant="primary" disabled={!link?.title.trim() || !/^https?:\/\//.test(link?.url ?? '')} onClick={async () => { await db.create('resources', { kind: 'link', title: link!.title.trim(), url: link!.url.trim(), subject_id: link!.subject_id }); setLink(null); }}>Add</Button></>}>
        <div className="space-y-3">
          <Field label="Title"><Input data-autofocus value={link?.title ?? ''} onChange={(e) => setLink({ ...link!, title: e.target.value })} /></Field>
          <Field label="URL" hint="Must start with http:// or https://. Opens in your browser."><Input value={link?.url ?? ''} onChange={(e) => setLink({ ...link!, url: e.target.value })} placeholder="https://" /></Field>
          <Field label="Subject"><SubjectSelect value={link?.subject_id ?? null} onChange={(v) => setLink({ ...link!, subject_id: v })} /></Field>
        </div>
      </Modal>
    </div>
  );
}
