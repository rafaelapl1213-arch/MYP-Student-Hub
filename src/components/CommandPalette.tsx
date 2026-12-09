import { useEffect, useMemo, useState } from 'react';
import { Search, ListTodo, NotebookPen, BookOpen, Layers, CornerDownLeft, Plus } from 'lucide-react';
import { useTable, useSubjects } from '../lib/store';
import { useNav, type Page } from '../lib/nav';
import { useEditors } from './editors';
import { useQuickAdd } from './QuickAdd';
import { cx } from './ui';

interface Item {
  id: string;
  label: string;
  hint?: string;
  icon: any;
  run: () => void;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const { navigate } = useNav();
  const ed = useEditors();
  const quick = useQuickAdd();
  const assignments = useTable('assignments');
  const notes = useTable('notes');
  const exams = useTable('exams');
  const decks = useTable('decks');
  const { active, get } = useSubjects();
  useEffect(() => {
    if (open) (setQ(''), setSel(0));
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const go = (p: Page, params?: Record<string, string>) => () => (navigate(p, params), onClose());
    const actions: Item[] = [
      { id: 'new-as', label: 'Add assessment', icon: Plus, run: () => (onClose(), quick.open('assessment')) },
      { id: 'new-a', label: 'Add assignment', icon: Plus, run: () => (onClose(), quick.open('assignment')) },
      { id: 'new-g', label: 'Enter a grade', icon: Plus, run: () => (onClose(), quick.open('grade')) },
      { id: 'new-e', label: 'Add event', icon: Plus, run: () => (onClose(), quick.open('event')) },
      { id: 'new-m', label: 'Add meeting', icon: Plus, run: () => (onClose(), quick.open('meeting')) },
      { id: 'new-t', label: 'Add task', icon: Plus, run: () => (onClose(), quick.open('task')) },
      { id: 'new-r', label: 'Add reminder', icon: Plus, run: () => (onClose(), quick.open('reminder')) },
      { id: 'new-s', label: 'Plan a study session', icon: Plus, run: () => (onClose(), quick.open('study')) },
      { id: 'imp-t', label: 'Import timetable', icon: Plus, run: () => (onClose(), navigate('timetable', { import: '1' })) },
    ];
    const pages: Item[] = (
      [
        ['today', 'Today'], ['timetable', 'Timetable'], ['tasks', 'Tasks & Calendar'], ['grades', 'Grades'], ['study', 'Study'], ['subjects', 'Subjects'],
        ['notes', 'Knowledge Bank'], ['reports', 'Reports'], ['analytics', 'Analytics'], ['years', 'Academic History'], ['core', 'IB Core'], ['assistant', 'AI Assistant'],
        ['notifications', 'Notifications'], ['backup', 'Backup & Restore'], ['account', 'Account & Sync'], ['settings', 'Settings'],
      ] as [Page, string][]
    ).map(([p, l]) => ({ id: 'p-' + p, label: l, hint: 'Page', icon: CornerDownLeft, run: go(p) }));
    const subj: Item[] = active.map((s) => ({ id: 's-' + s.id, label: s.name, hint: 'Subject workspace', icon: BookOpen, run: go('subject', { id: s.id }) }));
    const asg: Item[] = assignments.filter((a) => !a.archived).map((a) => ({ id: 'a-' + a.id, label: a.title, hint: `${get(a.subject_id)?.name ?? 'Assignment'}${a.due_date ? ' · due ' + a.due_date : ''}`, icon: ListTodo, run: go('task', { id: a.id }) }));
    const nts: Item[] = notes.map((n) => ({ id: 'n-' + n.id, label: n.title, hint: 'Note', icon: NotebookPen, run: go('notes', { id: n.id }) }));
    const exs: Item[] = exams.map((e) => ({ id: 'e-' + e.id, label: e.title, hint: 'Exam · ' + e.date, icon: Layers, run: go('study', { tab: 'revision', exam: e.id }) }));
    const dks: Item[] = decks.map((d) => ({ id: 'd-' + d.id, label: d.name, hint: 'Flashcard deck', icon: Layers, run: go('study', { tab: 'revision', deck: d.id }) }));
    const all = [...actions, ...pages, ...subj, ...asg, ...nts, ...exs, ...dks];
    const t = q.trim().toLowerCase();
    if (!t) return [...actions, ...pages].slice(0, 12);
    return all.filter((i) => (i.label + ' ' + (i.hint ?? '')).toLowerCase().includes(t)).slice(0, 30);
  }, [q, assignments, notes, exams, decks, active]);

  if (!open) return null;
  return (
    <div className="overlay-root fixed inset-0 z-50 flex items-start justify-center pt-[12vh] animate-fade" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="absolute inset-0 bg-black/25 dark:bg-black/50" onClick={onClose} />
      <div className="relative w-[600px] max-w-[92vw] bg-panel border border-line rounded-2xl shadow-pop overflow-hidden animate-in" role="dialog" aria-label="Quick find">
        <div className="flex items-center gap-2.5 px-4 h-12 border-b border-line">
          <Search size={16} className="text-subtle" />
          <input
            autoFocus
            value={q}
            onChange={(e) => (setQ(e.target.value), setSel(0))}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(items.length - 1, s + 1)));
              if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
              if (e.key === 'Enter') items[sel]?.run();
              if (e.key === 'Escape') onClose();
            }}
            placeholder="Search assignments, notes, subjects, or type a command…"
            className="flex-1 bg-transparent outline-none text-[14px] placeholder:text-subtle"
            aria-label="Search"
          />
        </div>
        <div className="max-h-[50vh] overflow-y-auto p-1.5">
          {items.map((it, i) => (
            <button key={it.id} onMouseEnter={() => setSel(i)} onClick={it.run} className={cx('w-full flex items-center gap-3 px-3 h-10 rounded-lg text-left', i === sel ? 'bg-accent-soft' : 'hover:bg-hover')}>
              <it.icon size={15} className={i === sel ? 'text-accent' : 'text-subtle'} />
              <span className="flex-1 truncate text-[13.5px]">{it.label}</span>
              {it.hint && <span className="text-[12px] text-subtle truncate max-w-[45%]">{it.hint}</span>}
            </button>
          ))}
          {!items.length && <div className="py-10 text-center text-[13px] text-muted">No matches</div>}
        </div>
      </div>
    </div>
  );
}
