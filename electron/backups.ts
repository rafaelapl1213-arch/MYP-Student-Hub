import fs from 'node:fs';
import path from 'node:path';
import type { AppDatabase } from './db';
import { backupsDir, stamp, uniquePath } from './paths';
import { validateBackup, toCsv } from '../shared/backup';

export interface BackupInfo {
  file: string;
  name: string;
  size: number;
  created: string;
  kind: 'manual' | 'auto' | 'safety';
}

export function writeBackup(db: AppDatabase, kind: BackupInfo['kind'], dir = backupsDir()): string {
  const json = JSON.stringify(db.exportAll(), null, 1);
  const file = uniquePath(dir, `${kind}-${stamp()}`, '.json');
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, json, { mode: 0o600 });
  // Verify what was written before committing it.
  const check = validateBackup(JSON.parse(fs.readFileSync(tmp, 'utf8')));
  if (!check.ok) {
    fs.unlinkSync(tmp);
    throw new Error('Backup verification failed: ' + check.errors.join('; '));
  }
  fs.renameSync(tmp, file);
  return file;
}

export function listBackups(dir = backupsDir()): BackupInfo[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((name) => {
      const file = path.join(dir, name);
      const st = fs.statSync(file);
      const kind = (name.startsWith('auto-') ? 'auto' : name.startsWith('safety-') ? 'safety' : 'manual') as BackupInfo['kind'];
      return { file, name, size: st.size, created: st.mtime.toISOString(), kind };
    })
    .sort((a, b) => b.created.localeCompare(a.created));
}

export function readBackup(file: string) {
  const st = fs.statSync(file);
  if (st.size > 500 * 1024 * 1024) throw new Error('Backup file is too large');
  const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { obj, validation: validateBackup(obj) };
}

/** Runs the periodic backup if due. Only deletes old *automatic* backups beyond the retention count the student chose. */
export function maybeAutoBackup(db: AppDatabase, now = Date.now()): string | null {
  const s = db.getSettings();
  if (s.backup.auto === 'off') return null;
  const period = s.backup.auto === 'daily' ? 86400000 : 7 * 86400000;
  const last = s.backup.last_auto ? Date.parse(s.backup.last_auto) : 0;
  if (now - last < period) return null;
  const file = writeBackup(db, 'auto');
  db.setSettings({ backup: { last_auto: new Date(now).toISOString() } });
  const autos = listBackups().filter((b) => b.kind === 'auto');
  for (const old of autos.slice(s.backup.keep)) fs.unlinkSync(old.file);
  return file;
}

export function exportCsv(db: AppDatabase, parent: string): string {
  const dir = uniquePath(parent, `MYP Student Hub export ${stamp()}`, '');
  fs.mkdirSync(dir, { recursive: true });
  const subjects = new Map((db.list('subjects') as any[]).map((s) => [s.id, s.name]));
  const subj = (r: any) => ({ subject: subjects.get(r.subject_id) ?? '' });
  const write = (name: string, rows: any[], cols: string[]) => fs.writeFileSync(path.join(dir, name), toCsv(rows, cols));
  write('assignments.csv', (db.list('assignments') as any[]).map((a) => ({ ...a, ...subj(a), subtasks_done: a.subtasks.filter((x: any) => x.done).length, subtasks_total: a.subtasks.length })), ['title', 'subject', 'type', 'priority', 'status', 'due_date', 'due_time', 'estimated_minutes', 'actual_minutes', 'subtasks_done', 'subtasks_total', 'completed_at', 'archived']);
  write('assessments.csv', (db.list('assessments') as any[]).map((a) => ({ ...a, ...subj(a), A: a.levels.A, B: a.levels.B, C: a.levels.C, D: a.levels.D })), ['date', 'subject', 'title', 'source', 'kind', 'A', 'B', 'C', 'D', 'feedback']);
  write('study_sessions.csv', (db.list('study_sessions') as any[]).map((s) => ({ ...s, ...subj(s) })), ['title', 'subject', 'start', 'end', 'status', 'actual_minutes', 'source', 'reason']);
  write('focus_log.csv', (db.list('focus_logs') as any[]).map((s) => ({ ...s, ...subj(s) })), ['started_at', 'ended_at', 'subject', 'kind', 'focus_minutes', 'completed']);
  write('events.csv', (db.list('events') as any[]).map((s) => ({ ...s, ...subj(s) })), ['title', 'subject', 'kind', 'start', 'end', 'all_day', 'recurrence', 'location']);
  write('flashcards.csv', db.list('flashcards') as any[], ['deck_id', 'front', 'back', 'due', 'interval', 'reps', 'lapses']);
  write('exams.csv', (db.list('exams') as any[]).map((s) => ({ ...s, ...subj(s), topics_done: s.topics.filter((t: any) => t.done).length, topics_total: s.topics.length })), ['title', 'subject', 'date', 'time', 'location', 'topics_done', 'topics_total']);
  return dir;
}
