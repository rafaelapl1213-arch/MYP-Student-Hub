import type { AppDatabase } from './db';
import { buildReminders, evaluateReminders, isPaused, type ReminderCandidate } from '../shared/reminders';
import { systemTimeZone, isValidTimeZone, todayIn, addDays, zonedToUtc } from '../shared/dates';
import { lessonsForDate } from '../shared/timetable';
import { seasonEvents } from '../shared/examseason';
import { blockOccurrences } from '../shared/blocks';

export interface NotifyFn {
  (n: { title: string; body: string; refType: string | null; refId: string | null; notificationId: string; key: string | null; silent: boolean; kind?: string }): void;
}

const LOOKBACK = 3 * 86400000;

export function tzOf(db: AppDatabase) {
  const tz = db.getSettings().timezone;
  return tz && isValidTimeZone(tz) ? tz : systemTimeZone();
}

/**
 * Reminder scheduler. Runs inside the app process (main window or menu-bar mode).
 * Fires due reminders, records them so they never repeat, re-fires snoozed ones and
 * turns reminders that came due while the app was closed into a single catch-up summary.
 */
export class ReminderScheduler {
  private timer: NodeJS.Timeout | null = null;
  private pending: NodeJS.Timeout | null = null;
  lastRun = 0;
  onMissed: (count: number) => void = () => {};

  constructor(private db: AppDatabase, private notify: NotifyFn) {}

  start(intervalMs = 30000) {
    this.stop();
    this.run();
    this.timer = setInterval(() => this.run(), intervalMs);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
  /** Debounced re-run after data changes (e.g. a deadline was edited). */
  poke() {
    if (!this.timer) return; // not started (e.g. packaged self-test): never deliver notifications
    if (this.pending) clearTimeout(this.pending);
    this.pending = setTimeout(() => this.run(), 1500);
  }

  candidates(now: number, from: number, to: number): ReminderCandidate[] {
    const db = this.db;
    const subjects = new Map((db.list('subjects') as any[]).map((s) => [s.id, s.name]));
    // Only the current academic year notifies; archived years never clutter notifications.
    const year = db.getSettings().active_year_id;
    const cur = <T extends { academic_year_id?: string | null }>(rows: T[]) => rows.filter((r) => !r.academic_year_id || r.academic_year_id === year);
    const settings = db.getSettings();
    const tz = tzOf(db);
    const extra: ReminderCandidate[] = [];
    if (settings.sounds.upcoming_lesson) {
      for (let d = todayIn(tz, from); d <= todayIn(tz, to); d = addDays(d, 1))
        for (const l of lessonsForDate(cur(db.list('timetables') as any[]) as any, d, [...cur(db.list('events') as any[]), ...seasonEvents(cur(db.list('academic_periods') as any[]))] as any, (db.get('academic_years', year ?? '') as any)?.schedule ?? null)) {
          if (!l.start || l.kind !== 'lesson') continue;
          const at = zonedToUtc(d, l.start, tz) - 5 * 60000;
          if (at < from || at > to) continue;
          extra.push({ key: `lesson:${l.slot}:${d}`, fireAt: at, originalFireAt: at, title: `${l.label} in 5 minutes`, body: [l.room && `Room ${l.room}`, l.teacher].filter(Boolean).join(' · '), refType: 'lesson' as any, refId: null, kind: 'lesson' });
        }
    }
    // 2.1.0: personal time blocks with a reminder (never for archived/past years: blocks are personal, not year data).
    const tbs = (db.list('time_blocks') as any[]).filter((b) => b.reminder_minutes !== null && b.reminder_minutes !== undefined);
    if (tbs.length) {
      const yr = (db.get('academic_years', year ?? '') as any)?.schedule ?? null;
      for (const o of blockOccurrences(tbs, todayIn(tz, from), addDays(todayIn(tz, to), 2), yr, [...(db.list('events') as any[]), ...seasonEvents(cur(db.list('academic_periods') as any[]))] as any)) {
        const b = tbs.find((x) => x.id === o.seriesId);
        const at = zonedToUtc(o.start.slice(0, 10), o.start.slice(11), tz) - b.reminder_minutes * 60000;
        if (at < from || at > to) continue;
        extra.push({ key: `block:${o.id}`, fireAt: at, originalFireAt: at, title: `${o.title} at ${o.start.slice(11)}`, body: b.reminder_minutes ? `In ${b.reminder_minutes} minutes` : 'Now', refType: 'event' as any, refId: null, kind: 'event' as any });
      }
    }
    return [...extra, ...buildReminders(
      {
        assignments: cur(db.list('assignments') as any),
        exams: cur(db.list('exams') as any),
        events: cur(db.list('events') as any),
        sessions: cur(db.list('study_sessions') as any),
        reminders: cur(db.list('reminders') as any),
        subjectName: (id) => (id ? subjects.get(id) ?? '' : ''),
      },
      settings,
      tz,
      from,
      to,
    )].sort((a, b) => a.fireAt - b.fireAt);
  }

  upcoming(now = Date.now(), hours = 48) {
    return this.candidates(now, now, now + hours * 3600000).filter((c) => c.fireAt > now).slice(0, 20);
  }

  run(now = Date.now()) {
    try {
      this.lastRun = now;
      const settings = this.db.getSettings();
      const cands = this.candidates(now, now - LOOKBACK, now + 60000);
      const log = this.db.reminderLog(now - LOOKBACK - 86400000);
      const { fire, missed, stale, resnooze } = evaluateReminders(now, cands, log);
      const silent = isPaused(settings, now);
      const logEntries: { key: string; status: string }[] = [];

      for (const c of fire) {
        const n = this.db.create('notifications', { title: c.title, body: c.body, kind: c.kind, ref_type: c.refType, ref_id: c.refId, dedupe_key: c.key });
        this.notify({ title: c.title, body: c.body, refType: c.refType, refId: c.refId, notificationId: n.id, key: c.key, silent, kind: c.kind });
        logEntries.push({ key: c.key, status: silent ? 'silent' : 'fired' });
      }
      // Only digest-type reminders are pointless after the fact; skip them silently.
      const relevantMissed = missed.filter((c) => !['daily', 'weekly'].includes(c.refType));
      for (const c of missed) logEntries.push({ key: c.key, status: 'missed' });
      for (const c of stale) logEntries.push({ key: c.key, status: 'stale' });
      if (relevantMissed.length) {
        this.db.createMany(
          'notifications',
          relevantMissed.map((c) => ({ title: c.title, body: c.body, kind: c.kind, ref_type: c.refType, ref_id: c.refId, dedupe_key: c.key, missed: true })),
        );
        const n = this.db.create('notifications', {
          title: `You missed ${relevantMissed.length} reminder${relevantMissed.length === 1 ? '' : 's'}`,
          body: 'They came due while MYP Student Hub was not running. Open the notification centre to review them.',
          kind: 'catchup',
        });
        this.notify({ title: n.title, body: n.body, refType: 'catchup', refId: null, notificationId: n.id, key: null, silent });
        this.onMissed(relevantMissed.length);
      }
      for (const key of resnooze) {
        const prev = (this.db.list('notifications', { where: { dedupe_key: key }, orderBy: 'created_at', desc: true, limit: 1 }) as any[])[0];
        if (prev) {
          const n = this.db.create('notifications', { title: prev.title, body: prev.body, kind: prev.kind, ref_type: prev.ref_type, ref_id: prev.ref_id, dedupe_key: key });
          this.notify({ title: prev.title, body: prev.body, refType: prev.ref_type, refId: prev.ref_id, notificationId: n.id, key, silent, kind: prev.kind });
        }
        logEntries.push({ key, status: silent ? 'silent' : 'fired' });
      }
      this.db.logReminders(logEntries);
      if (now % (6 * 3600000) < 60000) this.db.pruneReminderLog(now - 30 * 86400000);
      return { fired: fire.length, missed: relevantMissed.length, resnoozed: resnooze.length };
    } catch (e) {
      console.error('[scheduler]', e);
      return { fired: 0, missed: 0, resnoozed: 0, error: String(e) };
    }
  }

  snooze(notificationId: string, minutes: number) {
    const n = this.db.get('notifications', notificationId) as any;
    if (!n?.dedupe_key) throw new Error('This notification cannot be snoozed');
    this.db.logReminders([{ key: n.dedupe_key, status: 'snoozed', snooze_until: Date.now() + minutes * 60000 } as any]);
    this.db.update('notifications', notificationId, { read: true, dismissed: true });
  }
}
