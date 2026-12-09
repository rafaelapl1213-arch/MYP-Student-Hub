import { isMeetingKind, type Assignment, type CalEvent, type Reminder } from './schema';
import { addDays, addMinutesWall, wallMinutes } from './dates';
import { expandRecurring } from './recurrence';

/**
 * v2.0.1 record categories. Assessments and assignments are academic; tasks, meetings, events and reminders are not
 * and never enter any grade, GPA or IB calculation (those read only the `assessments` table).
 */
export const CATEGORIES = ['assessment', 'assignment', 'task', 'meeting', 'event', 'reminder'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_META: Record<Category, { label: string; plural: string; color: string; icon: string }> = {
  assessment: { label: 'Assessment', plural: 'Assessments', color: '#dc2626', icon: '◆' },
  assignment: { label: 'Assignment', plural: 'Assignments', color: '#0d9488', icon: '▤' },
  task: { label: 'Task', plural: 'Tasks', color: '#64748b', icon: '☐' },
  meeting: { label: 'Meeting', plural: 'Meetings', color: '#7c3aed', icon: '●' },
  event: { label: 'Event', plural: 'Events', color: '#16a34a', icon: '★' },
  reminder: { label: 'Reminder', plural: 'Reminders', color: '#ca8a04', icon: '⏰' },
};

/** Colour for one item: summative red, formative orange, learning teal, otherwise the category colour. */
export function itemColor(cat: Category, classification?: string | null) {
  if (cat === 'assessment' || cat === 'assignment') {
    if (classification === 'summative') return '#dc2626';
    if (classification === 'formative') return '#ea580c';
    if (classification === 'learning') return '#0d9488';
    return cat === 'assessment' ? '#dc2626' : '#64748b';
  }
  return CATEGORY_META[cat].color;
}

/** Stored item_type wins; rows without one (never after migration) fall back to the stored format/type only. */
export const assignmentCategory = (a: Pick<Assignment, 'format' | 'type'> & { item_type?: string | null }): 'assessment' | 'assignment' | 'task' =>
  (a.item_type as any) ?? (a.format === 'test' || a.type === 'test' || a.type === 'assessment' ? 'assessment' : 'assignment');
export const eventCategory = (e: Pick<CalEvent, 'kind'>): 'meeting' | 'event' => (isMeetingKind(e.kind) ? 'meeting' : 'event');

export interface Item {
  key: string;
  cat: Category;
  table: 'assignments' | 'events' | 'reminders';
  id: string;
  title: string;
  /** Date it belongs to (due date / start date / reminder date). Null = no date. */
  date: string | null;
  /** Start time (HH:mm) or null for date-only / all-day. */
  time: string | null;
  endTime: string | null;
  allDay: boolean;
  done: boolean;
  cancelled: boolean;
  subject_id: string | null;
  color: string;
  classification: string | null;
}

const hidden = (r: { converted_to?: unknown }) => !!r.converted_to;

/** One list of every category, with recurring events and reminders expanded inside [from, to]. */
export function collectItems(data: { assignments: Assignment[]; events: CalEvent[]; reminders: Reminder[] }, from: string, to: string): Item[] {
  const out: Item[] = [];
  for (const a of data.assignments) {
    if (a.archived || hidden(a)) continue;
    const cat = assignmentCategory(a);
    const time = a.start_time ?? a.due_time ?? null;
    out.push({ key: `a:${a.id}`, cat, table: 'assignments', id: a.id, title: (a as any).catch_up ? `Catch-up: ${a.title}` : a.title, date: a.due_date, time, endTime: a.start_time && a.duration_minutes ? addMinutesWall(`2000-01-01T${a.start_time}`, a.duration_minutes).slice(11) : null, allDay: !time, done: a.status === 'done' || a.status === 'graded' || a.status === 'awaiting_grade', cancelled: a.status === 'cancelled' || a.status === 'excused', subject_id: a.subject_id, color: itemColor(cat, a.classification), classification: a.classification });
  }
  for (const e of expandRecurring(data.events.filter((x) => !hidden(x)), `${from}T00:00`, `${to}T23:59`)) {
    const cat = eventCategory(e);
    out.push({ key: `e:${e.id}:${e.start}`, cat, table: 'events', id: e.occurrence_of ?? e.id, title: e.title, date: e.start.slice(0, 10), time: e.all_day ? null : e.start.slice(11, 16), endTime: e.all_day ? null : e.end.slice(11, 16), allDay: e.all_day, done: e.status === 'completed' || e.status === 'attended', cancelled: e.status === 'cancelled', subject_id: e.subject_id, color: itemColor(cat), classification: null });
  }
  for (const r of data.reminders) {
    if (hidden(r) || r.status === 'dismissed') continue;
    for (const at of reminderOccurrences(r, from, to)) out.push({ key: `r:${r.id}:${at}`, cat: 'reminder', table: 'reminders', id: r.id, title: r.title, date: at.slice(0, 10), time: at.slice(11, 16), endTime: null, allDay: false, done: r.status === 'done', cancelled: false, subject_id: r.subject_id, color: itemColor('reminder'), classification: null });
  }
  return out;
}

/** Reminder times (wall clock) inside [from, to] dates, following its repeat rule. A done one-off still shows once. */
export function reminderOccurrences(r: Pick<Reminder, 'at' | 'repeat' | 'repeat_until' | 'status'>, from: string, to: string): string[] {
  const d0 = r.at.slice(0, 10);
  const t = r.at.slice(11, 16);
  if (r.repeat === 'none') return d0 >= from && d0 <= to ? [r.at] : [];
  if (r.status === 'done') return [];
  const out: string[] = [];
  const end = r.repeat_until && r.repeat_until < to ? r.repeat_until : to;
  for (let d = d0 > from ? d0 : from, i = 0; d <= end && i < 400; d = addDays(d, 1), i++) {
    if (d < d0) continue;
    const wd = new Date(d + 'T00:00:00Z').getUTCDay();
    const ok = r.repeat === 'daily' || (r.repeat === 'weekdays' && wd >= 1 && wd <= 5) || (r.repeat === 'weekly' && wd === new Date(d0 + 'T00:00:00Z').getUTCDay()) || (r.repeat === 'monthly' && d.slice(8) === d0.slice(8));
    if (ok) out.push(`${d}T${t}`);
  }
  return out;
}

export type ItemFilter = 'all' | Category;
export type ItemView = 'today' | 'upcoming' | 'week' | 'overdue' | 'completed' | 'nodate';

export function filterItems(items: Item[], filter: ItemFilter, view: ItemView, today: string, nowTime = '00:00'): Item[] {
  const weekEnd = addDays(today, 6);
  const f = items.filter((i) => filter === 'all' || i.cat === filter);
  const v = f.filter((i) => {
    if (view === 'completed') return i.done;
    if (i.done || i.cancelled) return false;
    if (view === 'nodate') return !i.date;
    if (!i.date) return false;
    if (view === 'today') return i.date === today;
    if (view === 'week') return i.date >= today && i.date <= weekEnd;
    if (view === 'upcoming') return i.date >= today;
    // Overdue: past date, or today with a time already passed. Meetings, events and reminders are not "overdue".
    return (i.cat === 'assessment' || i.cat === 'assignment' || i.cat === 'task') && (i.date < today || (i.date === today && !!i.time && i.time < nowTime && i.cat !== 'assessment'));
  });
  return v.sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title));
}

/** Timed items on the same date that overlap [start, end). Used to warn — never to block saving. */
export function conflictsWith(items: Item[], date: string, start: string, end: string | null, ignoreKey?: string): Item[] {
  const s = wallMinutes(`${date}T${start}`);
  const e = end ? wallMinutes(`${date}T${end}`) : s + 1;
  return items.filter((i) => i.key !== ignoreKey && !i.cancelled && i.date === date && i.time && i.cat !== 'reminder' && (() => {
    const is = wallMinutes(`${date}T${i.time}`);
    const ie = i.endTime ? wallMinutes(`${date}T${i.endTime}`) : is + 1;
    return is < e && s < ie;
  })());
}

/* ------------------------------------------------------------------ Change type */

export interface Store {
  get(t: string, id: string): Promise<any> | any;
  create(t: string, row: any): Promise<any> | any;
  update(t: string, id: string, patch: any): Promise<any> | any;
  remove(t: string, id: string): Promise<any> | any;
}
type Ref = { table: 'assignments' | 'events' | 'reminders'; id: string };
const tableOf = (c: Category): Ref['table'] => (c === 'meeting' || c === 'event' ? 'events' : c === 'reminder' ? 'reminders' : 'assignments');

/** Possible warning before a change: recorded grades linked to this item stay in Grades (and still count). */
export function changeTypeWarning(src: { table: string; id: string; classification?: string | null }, to: Category, linkedGrades: number): string | null {
  const academic = to === 'assessment' || to === 'assignment';
  if (linkedGrades > 0 && !academic) return `${linkedGrades} recorded grade${linkedGrades === 1 ? ' is' : 's are'} linked to this item. ${linkedGrades === 1 ? 'It stays' : 'They stay'} in Grades and still count${linkedGrades === 1 ? 's' : ''} — delete ${linkedGrades === 1 ? 'it' : 'them'} in Grades if ${linkedGrades === 1 ? 'it was' : 'they were'} not real assessment results.`;
  if (src.table === 'assignments' && !academic && (src.classification === 'summative' || src.classification === 'formative')) return `This item is classified as ${src.classification}. As a ${CATEGORY_META[to].label.toLowerCase()} it will not appear in academic lists. You can undo this change.`;
  return null;
}

/**
 * Convert an item to another category. Same-table changes keep the record and remember the previous fields; changes
 * across tables create the new record and hide the original (kept, never deleted) so "Undo change" restores it.
 */
export async function changeType(db: Store, ref: Ref, to: Category): Promise<Ref> {
  const src = await db.get(ref.table, ref.id);
  if (!src) throw new Error('Item not found.');
  const target = tableOf(to);
  if (target === ref.table) {
    if (ref.table === 'assignments') {
      const prev = { item_type: src.item_type ?? null, converted_from: src.converted_from ?? null };
      await db.update('assignments', ref.id, { item_type: to, converted_from: { table: 'assignments', id: ref.id, prev } });
    } else if (ref.table === 'events') {
      const prev = { kind: src.kind, converted_from: src.converted_from ?? null };
      await db.update('events', ref.id, { kind: to === 'meeting' ? 'meeting' : 'event', converted_from: { table: 'events', id: ref.id, prev } });
    }
    return ref;
  }
  const date: string | null = ref.table === 'assignments' ? src.due_date : ref.table === 'events' ? src.start.slice(0, 10) : src.at.slice(0, 10);
  const time: string | null = ref.table === 'assignments' ? src.start_time ?? src.due_time : ref.table === 'events' ? (src.all_day ? null : src.start.slice(11, 16)) : src.at.slice(11, 16);
  const common = { title: src.title, subject_id: src.subject_id ?? null, academic_year_id: src.academic_year_id ?? null, project: src.project ?? null, converted_from: { table: ref.table, id: ref.id, prev: {} } };
  const notes = src.description || src.notes || '';
  let created: any;
  if (target === 'assignments') {
    created = await db.create('assignments', { ...common, item_type: to, due_date: date, due_time: time, description: notes, type: to === 'assessment' ? 'test' : 'other', format: to === 'assessment' ? 'test' : null, classification: 'unclassified' });
  } else if (target === 'events') {
    const d = date ?? new Date().toISOString().slice(0, 10);
    const start = `${d}T${time ?? '00:00'}`;
    const dur = src.duration_minutes ?? 60;
    created = await db.create('events', { ...common, kind: to === 'meeting' ? 'meeting' : 'event', start, end: time ? addMinutesWall(start, dur) : `${d}T23:59`, all_day: !time, notes });
  } else {
    created = await db.create('reminders', { ...common, at: `${date ?? new Date().toISOString().slice(0, 10)}T${time ?? '09:00'}`, notes });
  }
  const hide: any = { converted_to: { table: target, id: created.id } };
  if (ref.table === 'assignments') hide.archived = true;
  await db.update(ref.table, ref.id, hide);
  return { table: target, id: created.id };
}

/** Undo the last Change type on this item: restores the original exactly and removes the converted copy. */
export async function undoChangeType(db: Store, ref: Ref): Promise<Ref> {
  const cur = await db.get(ref.table, ref.id);
  const from = cur?.converted_from;
  if (!from) throw new Error('This item was not converted.');
  if (from.table === ref.table && from.id === ref.id) {
    await db.update(ref.table, ref.id, from.prev);
    return ref;
  }
  const orig = await db.get(from.table, from.id);
  if (!orig) throw new Error('The original item no longer exists.');
  await db.update(from.table, from.id, from.table === 'assignments' ? { converted_to: null, archived: false } : { converted_to: null });
  await db.remove(ref.table, ref.id);
  return { table: from.table, id: from.id };
}
