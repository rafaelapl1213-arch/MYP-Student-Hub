import type { Timer } from './schema';
import { uid } from './dates';

/**
 * Study timer state machine (stopwatch, countdown, Pomodoro). All state is absolute timestamps stored in a record, so
 * it survives minimising, sleep, app restarts and device changes, and two devices showing it agree.
 */
export type TimerPatch = Partial<Timer>;
const ms = (iso: string | null) => (iso ? Date.parse(iso) : 0);
const isoAt = (t: number) => new Date(t).toISOString();

export function elapsedMs(t: Pick<Timer, 'status' | 'accumulated_ms' | 'segment_started_at'>, now: number): number {
  const seg = t.status === 'running' && t.segment_started_at ? Math.max(0, now - ms(t.segment_started_at)) : 0;
  return Math.max(0, t.accumulated_ms + seg);
}
export function remainingMs(t: Pick<Timer, 'status' | 'accumulated_ms' | 'segment_started_at' | 'target_ms'>, now: number): number | null {
  return t.target_ms === null || t.target_ms === undefined ? null : Math.max(0, t.target_ms - elapsedMs(t, now));
}

export interface StartOptions {
  mode: Timer['mode'];
  target_ms?: number | null;
  subject_id?: string | null;
  assignment_id?: string | null;
  exam_id?: string | null;
  topic?: string;
  device_id?: string;
  phase?: Timer['phase'];
}
export function start(o: StartOptions, now: number): TimerPatch {
  if (o.mode !== 'stopwatch' && !(o.target_ms && o.target_ms > 0)) throw new Error('Choose a duration first.');
  return {
    mode: o.mode,
    status: 'running',
    run_id: uid(),
    started_at: isoAt(now),
    segment_started_at: isoAt(now),
    accumulated_ms: 0,
    target_ms: o.mode === 'stopwatch' ? null : o.target_ms!,
    phase: o.phase ?? 'focus',
    cycle: 0,
    subject_id: o.subject_id ?? null,
    assignment_id: o.assignment_id ?? null,
    exam_id: o.exam_id ?? null,
    topic: o.topic ?? '',
    device_id: o.device_id ?? '',
  };
}
export function pause(t: Timer, now: number): TimerPatch {
  if (t.status !== 'running') return {};
  return { status: 'paused', accumulated_ms: elapsedMs(t, now), segment_started_at: null };
}
export function resume(t: Timer, now: number): TimerPatch {
  if (t.status !== 'paused') return {};
  return { status: 'running', segment_started_at: isoAt(now) };
}
export function extend(t: Timer, addMs: number): TimerPatch {
  if (t.target_ms === null) return {};
  return { target_ms: t.target_ms + addMs, status: t.status === 'finished' ? 'paused' : t.status };
}
export function reset(): TimerPatch {
  return { status: 'idle', run_id: null, started_at: null, segment_started_at: null, accumulated_ms: 0, target_ms: null, cycle: 0, phase: 'focus' };
}
export function isFinished(t: Timer, now: number) {
  const r = remainingMs(t, now);
  return t.status === 'running' && r !== null && r <= 0;
}
/** Stop at the target time (not "now"), so time after the alarm is never counted. */
export function finish(t: Timer, now: number): TimerPatch {
  const total = t.target_ms !== null ? Math.min(elapsedMs(t, now), t.target_ms) : elapsedMs(t, now);
  return { status: 'finished', accumulated_ms: total, segment_started_at: null };
}

/** The study log for a run. Its id is derived from the run id, so saving twice (or from two devices) yields one record. */
export function sessionFor(t: Timer, now: number, notes = '') {
  if (!t.run_id || !t.started_at) return null;
  const elapsed = t.status === 'finished' ? t.accumulated_ms : elapsedMs(t, now);
  if (elapsed < 30000) return null;
  return {
    id: `run-${t.run_id}${t.mode === 'pomodoro' ? '-' + t.cycle : ''}`,
    timer_run_id: t.run_id,
    started_at: t.started_at,
    ended_at: isoAt(ms(t.started_at) + elapsed),
    focus_minutes: Math.round((elapsed / 60000) * 10) / 10,
    kind: 'focus' as const,
    completed: t.status === 'finished',
    session_type: t.mode,
    subject_id: t.subject_id,
    assignment_id: t.assignment_id,
    exam_id: t.exam_id,
    topic: t.topic,
    notes,
  };
}

export interface PomodoroConfig {
  focus: number;
  short_break: number;
  long_break: number;
  long_every: number;
  cycles: number;
}
/** After a Pomodoro phase finishes: the next phase (or null when all cycles are done). */
export function nextPomodoro(t: Timer, cfg: PomodoroConfig, now: number, autoStart: boolean): TimerPatch | null {
  const cycle = t.phase === 'focus' ? t.cycle + 1 : t.cycle;
  if (t.phase !== 'focus' && cycle >= cfg.cycles) return null;
  const phase: Timer['phase'] = t.phase === 'focus' ? (cycle % cfg.long_every === 0 ? 'long_break' : 'short_break') : 'focus';
  const mins = phase === 'focus' ? cfg.focus : phase === 'long_break' ? cfg.long_break : cfg.short_break;
  return {
    phase,
    cycle,
    run_id: phase === 'focus' ? t.run_id : t.run_id,
    status: autoStart ? 'running' : 'paused',
    accumulated_ms: 0,
    target_ms: mins * 60000,
    started_at: isoAt(now),
    segment_started_at: autoStart ? isoAt(now) : null,
  };
}

/** Merge two devices' timer states: the later updated_at wins; a stopped/finished state wins over a stale running one. */
export function resolveTimer(local: Timer, remote: Timer): Timer {
  if (local.run_id && local.run_id === remote.run_id) {
    const rank = (s: Timer['status']) => ({ idle: 0, running: 1, paused: 1, finished: 2 })[s];
    if (rank(local.status) !== rank(remote.status)) return rank(local.status) > rank(remote.status) ? local : remote;
  }
  return local.updated_at >= remote.updated_at ? local : remote;
}
