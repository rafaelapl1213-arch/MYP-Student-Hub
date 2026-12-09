import { Clock, Paperclip, ListChecks, AlertCircle } from 'lucide-react';
import type { Assignment } from '../../shared/schema';
import { useNav } from '../lib/nav';
import { useNow, useSubjects } from '../lib/store';
import { db } from '../lib/api';
import { Checkbox, SubjectDot, cx, Badge, useDialogs } from './ui';
import { dueLabel, dueTone, cap } from '../lib/format';
import { humanDuration } from '../../shared/dates';
import { isOverdue } from '../../shared/insights';

export const PRIORITY_COLOR: Record<string, string> = { low: '#94a3b8', medium: '#3b82f6', high: '#f59e0b', urgent: '#ef4444' };

export async function toggleDone(a: Assignment, done: boolean, toast?: (t: string, tone?: any, action?: any) => void) {
  await db.update('assignments', a.id, { status: done ? 'done' : a.status === 'done' ? 'todo' : a.status, completed_at: done ? new Date().toISOString() : null });
  if (done && toast) toast(`Completed “${a.title}”`, 'ok', { label: 'Undo', run: () => db.update('assignments', a.id, { status: a.status, completed_at: a.completed_at }) });
}

export function AssignmentRow({ a, compact, showSubject = true }: { a: Assignment; compact?: boolean; showSubject?: boolean }) {
  const { navigate } = useNav();
  const { today, wall } = useNow();
  const { get } = useSubjects();
  const { toast } = useDialogs();
  const s = get(a.subject_id);
  const done = a.status === 'done';
  const tone = dueTone(a.due_date, today, done);
  const od = isOverdue(a, wall);
  const subDone = a.subtasks.filter((x) => x.done).length;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => navigate('assignment', { id: a.id })}
      onKeyDown={(e) => e.key === 'Enter' && navigate('assignment', { id: a.id })}
      className={cx('group flex items-center gap-3 rounded-lg hover:bg-hover cursor-pointer transition-colors', compact ? 'px-2 py-1.5' : 'px-3 py-2.5')}
    >
      <Checkbox checked={done} onChange={(v) => toggleDone(a, v, toast)} color={s?.color} />
      <div className="flex-1 min-w-0">
        <div className={cx('text-[13.5px] font-medium truncate', done && 'line-through text-subtle')}>{a.title}</div>
        {!compact && (
          <div className="flex items-center gap-2.5 text-[12px] text-muted mt-0.5">
            {showSubject && s && (
              <span className="flex items-center gap-1.5">
                <SubjectDot color={s.color} size={7} />
                {s.name}
              </span>
            )}
            <span>{cap(a.type)}</span>
            {a.subtasks.length > 0 && (
              <span className="flex items-center gap-1">
                <ListChecks size={12} />
                {subDone}/{a.subtasks.length}
              </span>
            )}
            {a.estimated_minutes > 0 && !done && (
              <span className="flex items-center gap-1">
                <Clock size={12} />
                {humanDuration(Math.max(0, a.estimated_minutes - a.actual_minutes))} left
              </span>
            )}
          </div>
        )}
      </div>
      {a.priority !== 'medium' && !done && <span className="h-1.5 w-1.5 rounded-full" style={{ background: PRIORITY_COLOR[a.priority] }} title={`${cap(a.priority)} priority`} />}
      <span className={cx('text-[12px] tabular whitespace-nowrap flex items-center gap-1', tone === 'danger' ? 'text-danger font-medium' : tone === 'warn' ? 'text-warn font-medium' : 'text-subtle')}>
        {od && <AlertCircle size={12} />}
        {dueLabel(a.due_date, a.due_time, today)}
      </span>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const tone = status === 'done' ? 'ok' : status === 'in_progress' ? 'accent' : status === 'review' ? 'warn' : 'default';
  return <Badge tone={tone as any}>{cap(status)}</Badge>;
}
export { Paperclip };
