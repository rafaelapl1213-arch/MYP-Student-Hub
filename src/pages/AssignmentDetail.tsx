import { useEffect, useMemo, useState } from 'react';
import { AskAi } from '../components/AskAi';
import { ArrowLeft, Pencil, Copy, Archive, Trash2, Timer, Plus, Paperclip, FileText, ExternalLink, Sparkles, Clock, CalendarClock, Bell, ListChecks, FolderOpen } from 'lucide-react';
import { Button, Card, Checkbox, Empty, IconButton, Input, Select, SubjectDot, Textarea, useDialogs, Badge, Progress, cx, Modal } from '../components/ui';
import { AssignmentForm, useEditors } from '../components/editors';
import { useNav } from '../lib/nav';
import { useNow, useSettings, useSubjects, useTable, useAllTable } from '../lib/store';
import { api, db } from '../lib/api';
import { ALL_STATUSES, STATUS_LABEL, PRIORITIES, CLASSIFICATIONS, CLASSIFICATION_LABEL, FORMATS, FORMAT_LABEL } from '../../shared/schema';
import { AcademicPeriodSelect } from '../components/PeriodSelect';
import { cap, dueLabel, fileSize, fmtWall } from '../lib/format';
import { humanDuration, uid, wallMinutes, dueWall, wallToUtc } from '../../shared/dates';
import { offsetsForAssignment, offsetLabel } from '../../shared/reminders';
import { Markdown } from '../components/Markdown';
import { useAiStatus, aiOnce, parseJsonArray } from '../lib/ai';
import { isOverdue } from '../../shared/insights';

export function progressOf(a: { subtasks: { done: boolean }[]; status: string }) {
  if (a.status === 'done') return 100;
  if (a.subtasks.length) return Math.round((a.subtasks.filter((s) => s.done).length / a.subtasks.length) * 100);
  return { todo: 0, in_progress: 40, review: 80 }[a.status as 'todo'] ?? 0;
}

export function AssignmentDetail({ id }: { id: string }) {
  const { back, navigate } = useNav();
  const a = useAllTable('assignments').find((x) => x.id === id);
  const sessions = useTable('study_sessions').filter((s) => s.assignment_id === id);
  const resources = useTable('resources').filter((r) => r.assignment_id === id);
  const notes = useTable('notes').filter((n) => n.assignment_id === id);
  const periods = useTable('academic_periods');
  const { get } = useSubjects();
  const settings = useSettings();
  const { today, wall, tz } = useNow();
  const { confirm, toast } = useDialogs();
  const ed = useEditors();
  const ai = useAiStatus();
  const [editing, setEditing] = useState(false);
  const [noteDraft, setNoteDraft] = useState(a?.notes ?? '');
  const [noteEdit, setNoteEdit] = useState(false);
  const [newSub, setNewSub] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [logMin, setLogMin] = useState('');
  useEffect(() => {
    setNoteDraft(a?.notes ?? '');
  }, [a?.id]);

  if (!a) return <Empty icon={ListChecks} title="Assignment not found" action={<Button onClick={() => navigate('assignments')}>Back to assignments</Button>}>It may have been deleted.</Empty>;
  const s = get(a.subject_id);
  const up = (patch: any) => db.update('assignments', a.id, patch).catch((e) => toast(e.message, 'danger'));
  const pct = progressOf(a);
  const offsets = offsetsForAssignment(a, settings);
  const dueMs = a.due_date ? wallToUtc(dueWall(a.due_date, a.due_time), tz) : null;
  const plannedMin = sessions.filter((x) => x.status === 'planned').reduce((t, x) => t + wallMinutes(x.end) - wallMinutes(x.start), 0);

  const duplicate = async () => {
    const { id: _i, created_at, updated_at, completed_at, ...rest } = a;
    const copy = await db.create('assignments', { ...rest, title: a.title + ' (copy)', status: 'todo', actual_minutes: 0, subtasks: a.subtasks.map((x) => ({ ...x, id: uid(), done: false })) });
    toast('Duplicated');
    navigate('assignment', { id: copy.id });
  };
  const remove = async () => {
    const impact = await db.impact('assignments', a.id);
    if (await confirm({ title: 'Delete assignment?', message: `“${a.title}” will be permanently deleted.${impact.sessions ? ` ${impact.sessions} linked study session(s) will be kept but unlinked.` : ''} Consider archiving instead.`, danger: true, confirmLabel: 'Delete' })) {
      await db.remove('assignments', a.id);
      toast('Assignment deleted');
      navigate('assignments');
    }
  };
  const breakDown = async () => {
    setAiBusy(true);
    try {
      const reply = await aiOnce(
        `Break this school assignment into 4-8 concrete, ordered subtasks a Grade 10 student can tick off. Reply ONLY with a JSON array of short strings.\n\nTitle: ${a.title}\nSubject: ${s?.name ?? 'unknown'}\nType: ${a.type}\nDescription: ${a.description || '(none)'}\nMYP criteria: ${a.criteria.join(', ') || 'n/a'}`,
      );
      const items = parseJsonArray<string>(reply).filter((x) => typeof x === 'string' && x.trim()).slice(0, 12);
      await up({ subtasks: [...a.subtasks, ...items.map((t) => ({ id: uid(), title: t.slice(0, 300), done: false }))] });
      toast(`Added ${items.length} subtasks from the local AI — review and edit them`, 'info');
    } catch (e: any) {
      toast(e.message, 'danger');
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={back}>Back</Button>
        <div className="flex gap-1">
          <Button size="sm" icon={Timer} onClick={async () => (await api.timer.command({ type: 'start', mode: 'stopwatch', subject_id: a.subject_id, assignment_id: a.id, topic: a.title }), navigate('study'))}>Study this now</Button>
          <Button size="sm" icon={CalendarClock} onClick={() => ed.open({ kind: 'session', initial: { title: a.title, subject_id: a.subject_id, assignment_id: a.id } })}>Plan session</Button>
          <IconButton icon={Pencil} label="Edit" onClick={() => setEditing(true)} />
          <IconButton icon={Copy} label="Duplicate" onClick={duplicate} />
          <IconButton icon={Archive} label={a.archived ? 'Unarchive' : 'Archive'} onClick={() => (up({ archived: !a.archived }), toast(a.archived ? 'Restored from archive' : 'Archived'))} />
          <IconButton icon={Trash2} label="Delete" onClick={remove} className="hover:!text-danger" />
        </div>
      </div>

      <div className="flex items-start gap-4 mb-6">
        <Checkbox checked={a.status === 'done'} onChange={(v) => up({ status: v ? 'done' : 'todo', completed_at: v ? new Date().toISOString() : null })} color={s?.color} className="mt-2" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 text-[12.5px] text-muted mb-1">
            {s && (
              <button className="flex items-center gap-1.5 hover:text-ink" onClick={() => navigate('subject', { id: s.id })}>
                <SubjectDot color={s.color} /> {s.name}
              </button>
            )}
            <span>·</span>
            <span>{a.format ? FORMAT_LABEL[a.format] : cap(a.type)}</span>
            <Badge tone={a.classification === 'summative' ? 'danger' : a.classification === 'formative' ? 'warn' : a.classification === 'unclassified' ? 'muted' : 'accent'}>{CLASSIFICATION_LABEL[a.classification]}</Badge>
            {a.archived && <Badge tone="muted">Archived</Badge>}
            {isOverdue(a, wall) && <Badge tone="danger">Overdue</Badge>}
          </div>
          <h1 className={cx('text-[24px] font-semibold tracking-tight', a.status === 'done' && 'line-through text-subtle')}>{a.title}</h1>
          <div className="flex items-center gap-2 mt-3 flex-wrap">
            <AskAi prompt={`Help me plan “${a.title}”${a.due_date ? ` (due ${a.due_date})` : ''}: break it into steps and suggest when to do each.`} ctx={['deadlines', 'subject']} subject={a.subject_id} label="Plan with AI" />
            <Select className="!w-40 !h-8" value={a.status} onChange={(e) => up({ status: e.target.value, completed_at: ['done', 'graded'].includes(e.target.value) ? new Date().toISOString() : null })} aria-label="Status">
              {ALL_STATUSES.map((x) => <option key={x} value={x}>{STATUS_LABEL[x]}</option>)}
            </Select>
            <Select className={cx('!w-44 !h-8', a.classification === 'unclassified' && '!border-warn')} value={a.classification} onChange={(e) => up({ classification: e.target.value })} aria-label="Classification">
              {CLASSIFICATIONS.map((x) => <option key={x} value={x}>{CLASSIFICATION_LABEL[x]}</option>)}
            </Select>
            <Select className="!w-40 !h-8" value={a.format ?? ''} onChange={(e) => up({ format: e.target.value || null })} aria-label="Format">
              <option value="">Format…</option>
              {FORMATS.map((x) => <option key={x} value={x}>{FORMAT_LABEL[x]}</option>)}
            </Select>
{a.item_type !== 'task' && <AcademicPeriodSelect compact value={a.period_id} onChange={(v) => up({ period_id: v })} date={a.due_date} yearId={a.academic_year_id} />}
            <Select className="!w-32 !h-8" value={a.priority} onChange={(e) => up({ priority: e.target.value })} aria-label="Priority">
              {PRIORITIES.map((x) => <option key={x} value={x}>{cap(x)} priority</option>)}
            </Select>
            <Input type="date" className="!w-40 !h-8" value={a.due_date ?? ''} onChange={(e) => up({ due_date: e.target.value || null })} aria-label="Due date" />
            <Input type="time" className="!w-28 !h-8" value={a.due_time ?? ''} onChange={(e) => up({ due_time: e.target.value || null })} aria-label="Due time" />
            <span className="text-[13px] text-muted">{dueLabel(a.due_date, a.due_time, today)}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-8 space-y-4">
          <Card title="Description">
            {a.description ? <Markdown text={a.description} /> : <button className="text-[13px] text-subtle hover:text-muted" onClick={() => setEditing(true)}>Add a description…</button>}
          </Card>

          <Card
            title={`Subtasks${a.subtasks.length ? ` · ${a.subtasks.filter((x) => x.done).length}/${a.subtasks.length}` : ''}`}
            action={ai.ready && <Button size="sm" variant="soft" icon={Sparkles} disabled={aiBusy} onClick={breakDown}>{aiBusy ? 'Thinking…' : 'Break down with local AI'}</Button>}
          >
            <div className="space-y-0.5">
              {a.subtasks.map((st, i) => (
                <div key={st.id} className="group flex items-center gap-3 px-1 py-1.5 rounded-md hover:bg-hover">
                  <Checkbox checked={st.done} onChange={(v) => up({ subtasks: a.subtasks.map((x, j) => (j === i ? { ...x, done: v } : x)) })} strike label={st.title} color={s?.color} />
                  <button className="ml-auto opacity-0 group-hover:opacity-100 text-subtle hover:text-danger" aria-label="Remove subtask" onClick={() => up({ subtasks: a.subtasks.filter((_, j) => j !== i) })}>
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
            <form className="mt-2" onSubmit={(e) => (e.preventDefault(), newSub.trim() && up({ subtasks: [...a.subtasks, { id: uid(), title: newSub.trim(), done: false }] }), setNewSub(''))}>
              <Input className="!h-8" placeholder="Add a subtask…" value={newSub} onChange={(e) => setNewSub(e.target.value)} />
            </form>
          </Card>

          <Card title="Notes" action={<Button size="sm" variant="ghost" onClick={() => (noteEdit && up({ notes: noteDraft }), setNoteEdit(!noteEdit))}>{noteEdit ? 'Done' : 'Edit'}</Button>}>
            {noteEdit ? (
              <Textarea rows={8} value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} onBlur={() => up({ notes: noteDraft })} placeholder="Markdown supported" />
            ) : a.notes ? (
              <Markdown text={a.notes} />
            ) : (
              <div className="text-[13px] text-subtle">No notes yet.</div>
            )}
            {notes.length > 0 && (
              <div className="mt-3 pt-3 border-t border-line">
                <div className="section-title mb-1.5">Linked notebook pages</div>
                {notes.map((n) => (
                  <button key={n.id} onClick={() => navigate('notes', { id: n.id })} className="flex items-center gap-2 text-[13px] py-1 hover:text-accent">
                    <FileText size={13} /> {n.title}
                  </button>
                ))}
              </div>
            )}
          </Card>

          <Card title="Attachments" icon={Paperclip} action={<Button size="sm" icon={Plus} onClick={() => api.files.import({ subject_id: a.subject_id, assignment_id: a.id }).then((r: any[]) => r.length && toast(`Attached ${r.length} file(s)`)).catch((e: any) => toast(e.message, 'danger'))}>Attach files</Button>}>
            {resources.length ? (
              <div className="divide-y divide-line">
                {resources.map((r) => (
                  <div key={r.id} className="flex items-center gap-3 py-2">
                    <FileText size={16} className="text-subtle" />
                    <button className="flex-1 text-left text-[13px] truncate hover:text-accent" onClick={() => api.files.open(r.id).catch((e: any) => toast(e.message, 'danger'))}>{r.original_name || r.title}</button>
                    <span className="text-[12px] text-subtle">{fileSize(r.size)}</span>
                    <IconButton icon={FolderOpen} label="Show in Finder" onClick={() => api.files.open(r.id, true)} />
                    <IconButton icon={Trash2} label="Remove attachment" onClick={async () => (await confirm({ title: 'Remove attachment?', message: `The app's copy of “${r.original_name}” will be deleted. The original file you attached is not affected.`, danger: true, confirmLabel: 'Remove' })) && db.remove('resources', r.id)} />
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[13px] text-subtle">Attach task sheets, rubrics or drafts. Files are copied into the app's private Resources folder.</div>
            )}
          </Card>
        </div>

        <div className="col-span-4 space-y-4">
          <Card title="Progress">
            <div className="flex items-baseline justify-between mb-2">
              <span className="text-[26px] font-semibold tabular">{pct}%</span>
              <span className="text-[12px] text-muted">{a.subtasks.length ? 'from subtasks' : 'from status'}</span>
            </div>
            <Progress value={pct} color={s?.color} />
            <div className="grid grid-cols-2 gap-3 mt-4 text-[12.5px]">
              <div>
                <div className="text-muted">Estimated</div>
                <div className="font-semibold">{humanDuration(a.estimated_minutes)}</div>
              </div>
              <div>
                <div className="text-muted">Logged</div>
                <div className="font-semibold">{humanDuration(a.actual_minutes)}</div>
              </div>
              <div>
                <div className="text-muted">Planned ahead</div>
                <div className="font-semibold">{humanDuration(plannedMin)}</div>
              </div>
              <div>
                <div className="text-muted">Remaining</div>
                <div className="font-semibold">{humanDuration(Math.max(0, a.estimated_minutes - a.actual_minutes))}</div>
              </div>
            </div>
            <form className="flex gap-2 mt-3" onSubmit={(e) => (e.preventDefault(), +logMin > 0 && up({ actual_minutes: a.actual_minutes + Math.round(+logMin) }), setLogMin(''))}>
              <Input className="!h-8" type="number" min={1} placeholder="Log minutes worked" value={logMin} onChange={(e) => setLogMin(e.target.value)} aria-label="Log minutes worked" />
              <Button size="sm" type="submit" icon={Clock}>Log</Button>
            </form>
          </Card>

          <Card title="MYP criteria">
            {a.criteria.length ? (
              <div className="space-y-1.5">
                {a.criteria.map((c) => (
                  <div key={c} className="flex items-center gap-2 text-[13px]">
                    <span className="h-6 w-6 rounded-md bg-accent-soft text-accent font-semibold flex items-center justify-center text-[12px]">{c}</span>
                    <span className="text-muted truncate">{s?.criteria_names[c]}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[13px] text-subtle">No criteria linked. Edit the assignment to choose them.</div>
            )}
            <Button size="sm" className="mt-3 w-full" onClick={() => ed.open({ kind: 'assessment', initial: { subject_id: a.subject_id ?? undefined, title: a.title, assignment_id: a.id } })}>Record result</Button>
          </Card>

          <Card title="Reminders" icon={Bell}>
            {!a.due_date ? (
              <div className="text-[13px] text-subtle">Set a due date to get reminders.</div>
            ) : a.status === 'done' ? (
              <div className="text-[13px] text-subtle">Completed — no more reminders.</div>
            ) : (
              <div className="space-y-1 text-[12.5px]">
                {offsets.map((o) => {
                  const at = dueMs! - o * 60000;
                  return (
                    <div key={o} className={cx('flex justify-between', at < Date.now() && 'text-subtle line-through')}>
                      <span>{offsetLabel(o)}</span>
                      <span className="tabular">{new Date(at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz })}</span>
                    </div>
                  );
                })}
                {a.custom_reminder_at && <div className="flex justify-between"><span>Custom</span><span>{fmtWall(a.custom_reminder_at)}</span></div>}
                <div className="text-subtle pt-1">{a.reminder_offsets ? 'Custom for this assignment' : 'Your defaults for this type'} · quiet hours apply</div>
              </div>
            )}
          </Card>

          <Card title="Study sessions">
            {sessions.length ? (
              <div className="space-y-1">
                {sessions.sort((x, y) => x.start.localeCompare(y.start)).map((x) => (
                  <button key={x.id} onClick={() => ed.open({ kind: 'session', initial: x })} className="w-full flex items-center justify-between text-[12.5px] px-2 py-1.5 rounded-md hover:bg-hover">
                    <span className={cx(x.status !== 'planned' && 'text-subtle')}>{fmtWall(x.start)}</span>
                    <Badge tone={x.status === 'completed' ? 'ok' : x.status === 'missed' ? 'danger' : x.status === 'cancelled' ? 'muted' : 'accent'}>{cap(x.status)}</Badge>
                  </button>
                ))}
              </div>
            ) : (
              <div className="text-[13px] text-subtle">None yet. Use the planner or plan one manually.</div>
            )}
          </Card>
        </div>
      </div>

      <Modal open={editing} onClose={() => setEditing(false)} title="Edit assignment" width={680}>
        <AssignmentForm initial={a} onSaved={() => setEditing(false)} onCancel={() => setEditing(false)} />
      </Modal>
    </div>
  );
}
export { ExternalLink };

export const TaskDetail = AssignmentDetail;
