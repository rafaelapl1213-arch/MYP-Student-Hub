import { useState } from 'react';
import { Plus, BookOpen, ArrowUp, ArrowDown, Archive, RotateCcw, Trash2, Pencil, Copy } from 'lucide-react';
import { Button, Empty, PageHeader, SubjectDot, Badge, IconButton, useDialogs, Modal, Checkbox } from '../components/ui';
import { SubjectSettings } from './Subject';
import { useNav } from '../lib/nav';
import { useAllTable, useSubjects, useYear } from '../lib/store';
import { db } from '../lib/api';
import type { Subject } from '../../shared/schema';

export function Subjects() {
  const { all } = useSubjects();
  const everything = useAllTable('subjects');
  const { year, readOnly, years } = useYear();
  const { navigate } = useNav();
  const { confirm, toast } = useDialogs();
  const [edit, setEdit] = useState<Subject | null | 'new'>(null);
  const [copy, setCopy] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const current = [...all].sort((a, b) => Number(a.archived) - Number(b.archived) || a.sort_order - b.sort_order);
  const previous = everything.filter((s) => s.academic_year_id !== year?.id && !current.some((c) => c.lineage_id && c.lineage_id === s.lineage_id));

  const move = async (s: Subject, dir: -1 | 1) => {
    const act = current.filter((x) => !x.archived);
    const i = act.findIndex((x) => x.id === s.id);
    const j = i + dir;
    if (j < 0 || j >= act.length) return;
    const order = [...act];
    [order[i], order[j]] = [order[j], order[i]];
    for (let k = 0; k < order.length; k++) if (order[k].sort_order !== k) await db.update('subjects', order[k].id, { sort_order: k });
  };
  const remove = async (s: Subject) => {
    const imp = await db.impact('subjects', s.id);
    const total = Object.values(imp).reduce((a, b) => a + b, 0);
    if (total > 0) {
      if (await confirm({ title: `${s.name} has academic history`, message: `It has ${imp.assessments} grade record(s), ${imp.assignments} task(s) and ${imp.notes} note(s). Archive it instead — it disappears from everyday views but all history stays.`, confirmLabel: 'Archive instead' })) await db.update('subjects', s.id, { archived: true });
      return;
    }
    if (await confirm({ title: `Delete ${s.name}?`, message: 'This subject is empty, so nothing else is affected.', danger: true, confirmLabel: 'Delete' })) await db.remove('subjects', s.id);
  };
  return (
    <div>
      <PageHeader title="Subjects" subtitle={year ? `${year.name} · ${year.programme === 'ibdp' ? 'IB Diploma' : 'MYP'}` : 'No active academic year'} actions={!readOnly && <>{previous.length > 0 && <Button icon={Copy} onClick={() => setCopy(true)}>Copy from a previous year</Button>}<Button variant="primary" icon={Plus} onClick={() => setEdit('new')}>Add subject</Button></>} />
      {current.length ? (
        <div className="card divide-y divide-line">
          {current.map((s) => (
            <div key={s.id} className={'flex items-center gap-3 px-4 py-3 ' + (s.archived ? 'opacity-55' : '')}>
              <SubjectDot color={s.color} size={11} />
              <button className="flex-1 min-w-0 text-left" onClick={() => navigate('subject', { id: s.id })}>
                <div className="text-[14px] font-medium">{s.name} {s.level && <Badge tone="accent">{s.level}</Badge>} {s.archived && <Badge tone="muted">Archived</Badge>}</div>
                <div className="text-[12px] text-muted truncate">{[s.teacher, s.classroom && `Room ${s.classroom}`, s.subject_group, s.target_grade && `Target ${s.target_grade}`, s.credits !== 1 && `${s.credits} credits`].filter(Boolean).join(' · ') || 'No details yet'}</div>
              </button>
              {!readOnly && (
                <div className="flex items-center">
                  {!s.archived && <><IconButton icon={ArrowUp} label="Move up" onClick={() => move(s, -1)} /><IconButton icon={ArrowDown} label="Move down" onClick={() => move(s, 1)} /></>}
                  <IconButton icon={Pencil} label="Edit" onClick={() => setEdit(s)} />
                  {s.archived ? <IconButton icon={RotateCcw} label="Restore" onClick={() => (db.update('subjects', s.id, { archived: false }), toast('Subject restored'))} /> : <IconButton icon={Archive} label="Archive" onClick={() => (db.update('subjects', s.id, { archived: true }), toast('Archived — history kept'))} />}
                  <IconButton icon={Trash2} label="Delete" onClick={() => remove(s)} />
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <Empty icon={BookOpen} title="No subjects in this academic year" action={!readOnly && <Button variant="primary" icon={Plus} onClick={() => setEdit('new')}>Add subject</Button>} />
      )}
      <SubjectSettings s={edit === 'new' ? null : edit} open={!!edit} onClose={() => setEdit(null)} />
      <Modal open={copy} onClose={() => setCopy(false)} title="Copy subjects from a previous year" width={520} description="Creates new subjects in this year that continue the same subject history. Grades and tasks are not copied." footer={<><Button onClick={() => setCopy(false)}>Cancel</Button><Button variant="primary" disabled={!picked.size} onClick={async () => { for (const id of picked) { const s = everything.find((x) => x.id === id)!; await db.create('subjects', { name: s.name, color: s.color, teacher: s.teacher, classroom: s.classroom, criteria_names: s.criteria_names, active_criteria: s.active_criteria, boundaries: s.boundaries, target_grade: s.target_grade, lineage_id: s.lineage_id ?? s.id, programme: year?.programme ?? 'myp', credits: s.credits, sort_order: current.length }); } setPicked(new Set()); setCopy(false); toast('Subjects copied'); }}>Copy {picked.size || ''}</Button></>}>
        <div className="space-y-1.5 max-h-80 overflow-y-auto">
          {previous.map((s) => <Checkbox key={s.id} checked={picked.has(s.id)} onChange={(v) => setPicked((p) => { const n = new Set(p); v ? n.add(s.id) : n.delete(s.id); return n; })} label={<span>{s.name} <span className="text-subtle text-[12px]">({years.find((y) => y.id === s.academic_year_id)?.name ?? '—'})</span></span>} />)}
        </div>
      </Modal>
    </div>
  );
}
