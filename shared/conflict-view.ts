/**
 * Human-readable comparison of two versions of one record (sync conflicts): only the fields that differ, with plain
 * labels and values — no JSON, no internal ids.
 */
const HIDDEN = new Set(['id', 'created_at', 'updated_at', 'year_id', 'academic_year_id', 'period_id', 'subject_id', 'exam_id', 'deleted_at', 'stored_name', 'cloud_path', 'sha256', 'source_id']);
const LABELS: Record<string, string> = { due_date: 'Due date', due_time: 'Due time', title: 'Title', name: 'Name', notes: 'Notes', status: 'Status', score: 'Score', max_score: 'Out of', grade: 'Grade', weight: 'Weight', start: 'Start', end: 'End', priority: 'Priority', kind: 'Type', type: 'Type', description: 'Description', completed: 'Completed', completed_at: 'Completed on' };

export const fieldLabel = (k: string) => LABELS[k] ?? (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, ' ');

export function displayValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) {
      const d = new Date(v);
      if (!Number.isNaN(d.getTime())) return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      const d = new Date(v + 'T12:00:00');
      if (!Number.isNaN(d.getTime())) return d.toLocaleDateString(undefined, { dateStyle: 'medium' });
    }
    return v.length > 140 ? v.slice(0, 140) + '…' : v;
  }
  if (Array.isArray(v)) return v.length ? v.map((x) => (typeof x === 'object' ? '…' : String(x))).join(', ').slice(0, 140) : '—';
  if (typeof v === 'object') return `${Object.keys(v as object).length} setting(s)`;
  return String(v);
}

export interface ConflictRow { field: string; label: string; mine: string; theirs: string }

export function compareVersions(mine: Record<string, unknown> | null, theirs: Record<string, unknown> | null): { deletedMine: boolean; deletedTheirs: boolean; rows: ConflictRow[] } {
  if (!mine || !theirs) return { deletedMine: !mine, deletedTheirs: !theirs, rows: [] };
  const keys = [...new Set([...Object.keys(mine), ...Object.keys(theirs)])].filter((k) => !HIDDEN.has(k));
  const rows: ConflictRow[] = [];
  for (const k of keys) {
    if (JSON.stringify(mine[k] ?? null) === JSON.stringify(theirs[k] ?? null)) continue;
    rows.push({ field: k, label: fieldLabel(k), mine: displayValue(mine[k]), theirs: displayValue(theirs[k]) });
  }
  return { deletedMine: false, deletedTheirs: false, rows };
}
