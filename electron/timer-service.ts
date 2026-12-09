import type { AppDatabase } from './db';
import * as T from '../shared/studytimer';
import type { Timer } from '../shared/schema';

/**
 * Runs in the Mac app's main process so the study timer keeps working (and alerts) while the window is hidden.
 * The timer itself is a database record ("timers/active"), so it also survives restarts and syncs to the iPhone.
 */
export class TimerService {
  private iv: NodeJS.Timeout | null = null;
  onFinish: (t: Timer, what: 'countdown' | 'focus' | 'break' | 'pomodoro_done') => void = () => {};
  constructor(private db: AppDatabase, private deviceId: string) {}

  get(): Timer | null {
    return (this.db.get('timers', 'active') as Timer | null) ?? null;
  }
  private write(patch: Partial<Timer>) {
    const cur = this.get();
    const t = cur ? this.db.update('timers', 'active', patch) : this.db.create('timers', { id: 'active', ...patch });
    this.loop();
    return t as Timer;
  }
  /** (Re)arm the 1-second check only while something is running. */
  loop() {
    const t = this.get();
    const need = t?.status === 'running' && t.target_ms !== null;
    if (need && !this.iv) this.iv = setInterval(() => this.tick(), 1000);
    if (!need && this.iv) (clearInterval(this.iv), (this.iv = null));
  }
  tick(now = Date.now()) {
    const t = this.get();
    if (!t || !T.isFinished(t, now)) return;
    const finished = this.write(T.finish(t, now));
    const s = this.db.getSettings();
    if (t.mode === 'pomodoro') {
      if (t.phase === 'focus') this.saveSession(finished, now);
      const next = T.nextPomodoro(finished, { focus: s.timer.focus, short_break: s.timer.short_break, long_break: s.timer.long_break, long_every: s.timer.long_every, cycles: s.study_timer.pomodoro_cycles }, now, s.study_timer.auto_continue || (t.phase === 'focus' && s.timer.auto_start_breaks));
      if (next) this.write(next);
      this.onFinish(finished, next ? (t.phase === 'focus' ? 'focus' : 'break') : 'pomodoro_done');
    } else {
      this.saveSession(finished, now);
      this.onFinish(finished, 'countdown');
    }
  }
  saveSession(t: Timer, now = Date.now(), notes = '') {
    const s = T.sessionFor(t, now, notes);
    if (!s || this.db.get('focus_logs', s.id)) return null; // idempotent
    return this.db.create('focus_logs', s);
  }
  command(c: { type: string; mode?: Timer['mode']; target_ms?: number; add_ms?: number; subject_id?: string | null; assignment_id?: string | null; exam_id?: string | null; topic?: string; notes?: string }) {
    const now = Date.now();
    const t = this.get();
    switch (c.type) {
      case 'start': {
        if (t && (t.status === 'running' || t.status === 'paused') && t.mode === 'stopwatch') this.saveSession(t, now);
        const s = this.db.getSettings();
        const target = c.mode === 'pomodoro' ? s.timer.focus * 60000 : c.target_ms;
        return this.write(T.start({ mode: c.mode ?? 'stopwatch', target_ms: target, subject_id: c.subject_id, assignment_id: c.assignment_id, exam_id: c.exam_id, topic: c.topic, device_id: this.deviceId }, now));
      }
      case 'pause':
        return t ? this.write(T.pause(t, now)) : null;
      case 'resume':
        return t ? this.write(T.resume(t, now)) : null;
      case 'extend':
        return t ? this.write(T.extend(t, c.add_ms ?? 5 * 60000)) : null;
      case 'context':
        return t ? this.write({ subject_id: c.subject_id ?? null, assignment_id: c.assignment_id ?? null, exam_id: c.exam_id ?? null, topic: c.topic ?? '' }) : null;
      case 'stop': {
        if (!t) return null;
        const stopped = this.write(t.status === 'running' ? T.pause(t, now) : {});
        const saved = this.saveSession({ ...stopped, status: 'finished' }, now, c.notes ?? '');
        this.write(T.reset());
        return saved;
      }
      case 'discard':
        return this.write(T.reset());
      default:
        throw new Error('Unknown timer command');
    }
  }
  /** Mac went to sleep: if the student chose not to count sleep, pause at the moment of sleep. */
  onSuspend() {
    const t = this.get();
    if (t?.status === 'running' && !this.db.getSettings().study_timer.count_sleep) this.write(T.pause(t, Date.now()));
  }
}
