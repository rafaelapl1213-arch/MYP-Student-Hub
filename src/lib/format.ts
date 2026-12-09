import { format, parseISO } from 'date-fns';
import { diffDays, relativeDay } from '../../shared/dates';

export const fmtDay = (d: string) => format(parseISO(d), 'EEE d MMM');
export const fmtDayLong = (d: string) => format(parseISO(d), 'EEEE d MMMM yyyy');
export const fmtMonth = (d: string) => format(parseISO(d), 'MMMM yyyy');
export const fmtWall = (w: string) => format(parseISO(w), 'EEE d MMM, HH:mm');
export const fmtTs = (iso: string) => format(new Date(iso), 'd MMM yyyy, HH:mm');
export const fmtTime = (w: string) => w.slice(11, 16);

export function dueLabel(due: string | null, time: string | null, today: string) {
  if (!due) return 'No due date';
  const rel = relativeDay(due, today);
  const n = diffDays(due, today);
  const base = Math.abs(n) <= 6 ? rel.charAt(0).toUpperCase() + rel.slice(1) : fmtDay(due);
  return time ? `${base}, ${time}` : base;
}
export function dueTone(due: string | null, today: string, done = false): 'danger' | 'warn' | 'muted' | 'ok' {
  if (done) return 'ok';
  if (!due) return 'muted';
  const n = diffDays(due, today);
  if (n < 0) return 'danger';
  if (n <= 1) return 'warn';
  return 'muted';
}
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const fileSize = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);
