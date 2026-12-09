import type { Assignment } from './schema';
import { dueWall } from './dates';
import { isOverdue } from './insights';

export const PRI_RANK: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

export function filterAssignments(list: Assignment[], f: { q: string; subject: string; status: string; type: string; priority: string; archived: boolean; overdueOnly: boolean }, wall: string) {
  const q = f.q.trim().toLowerCase();
  return list.filter(
    (a) =>
      (f.archived ? a.archived : !a.archived) &&
      (!f.subject || a.subject_id === f.subject) &&
      (!f.status || (f.status === 'open' ? a.status !== 'done' : a.status === f.status)) &&
      (!f.type || a.type === f.type) &&
      (!f.priority || a.priority === f.priority) &&
      (!f.overdueOnly || isOverdue(a, wall)) &&
      (!q || (a.title + ' ' + a.description + ' ' + a.notes + ' ' + a.subtasks.map((s) => s.title).join(' ')).toLowerCase().includes(q)),
  );
}
export function sortAssignments(list: Assignment[], by: string) {
  const due = (a: Assignment) => (a.due_date ? dueWall(a.due_date, a.due_time) : '9999');
  return [...list].sort((a, b) => {
    if (by === 'priority') return PRI_RANK[a.priority] - PRI_RANK[b.priority] || due(a).localeCompare(due(b));
    if (by === 'title') return a.title.localeCompare(b.title);
    if (by === 'created') return b.created_at.localeCompare(a.created_at);
    if (by === 'subject') return (a.subject_id ?? '').localeCompare(b.subject_id ?? '') || due(a).localeCompare(due(b));
    return due(a).localeCompare(due(b)) || PRI_RANK[a.priority] - PRI_RANK[b.priority];
  });
}
