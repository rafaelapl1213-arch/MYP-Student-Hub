/** Pomodoro-style focus timer state machine. Uses absolute timestamps, so it stays accurate through sleep or minimising. */
export type Phase = 'focus' | 'short_break' | 'long_break';
export interface TimerConfig {
  focus: number;
  short_break: number;
  long_break: number;
  long_every: number;
}
export interface TimerState {
  phase: Phase;
  running: boolean;
  endsAt: number | null; // ms, when running
  remainingMs: number; // when paused / idle
  durationMs: number;
  startedAt: number | null; // first start of this phase
  completedFocus: number;
  subject_id: string | null;
  assignment_id: string | null;
}

export function initialTimer(cfg: TimerConfig): TimerState {
  return { phase: 'focus', running: false, endsAt: null, remainingMs: cfg.focus * 60000, durationMs: cfg.focus * 60000, startedAt: null, completedFocus: 0, subject_id: null, assignment_id: null };
}
export function remaining(s: TimerState, now: number): number {
  return s.running && s.endsAt !== null ? Math.max(0, s.endsAt - now) : s.remainingMs;
}
export function start(s: TimerState, now: number): TimerState {
  if (s.running) return s;
  return { ...s, running: true, endsAt: now + s.remainingMs, startedAt: s.startedAt ?? now };
}
export function pause(s: TimerState, now: number): TimerState {
  if (!s.running) return s;
  return { ...s, running: false, remainingMs: remaining(s, now), endsAt: null };
}
export function setPhase(s: TimerState, phase: Phase, cfg: TimerConfig): TimerState {
  const ms = cfg[phase] * 60000;
  return { ...s, phase, running: false, endsAt: null, remainingMs: ms, durationMs: ms, startedAt: null };
}
export function reset(s: TimerState, cfg: TimerConfig): TimerState {
  return setPhase(s, s.phase, cfg);
}
export function nextPhase(s: TimerState, cfg: TimerConfig): Phase {
  if (s.phase !== 'focus') return 'focus';
  return (s.completedFocus + 1) % cfg.long_every === 0 ? 'long_break' : 'short_break';
}
/** Minutes actually focused so far in this phase. */
export function elapsedMinutes(s: TimerState, now: number): number {
  return Math.max(0, (s.durationMs - remaining(s, now)) / 60000);
}
/** Called on each tick. If the phase finished, returns the completed phase and the next state. */
export function tick(s: TimerState, now: number, cfg: TimerConfig, autoStartBreaks = false): { state: TimerState; finished: Phase | null } {
  if (!s.running || s.endsAt === null || now < s.endsAt) return { state: s, finished: null };
  const finished = s.phase;
  const np = nextPhase(s, cfg);
  let next = setPhase({ ...s, completedFocus: finished === 'focus' ? s.completedFocus + 1 : s.completedFocus }, np, cfg);
  if (autoStartBreaks && np !== 'focus') next = start(next, now);
  return { state: next, finished };
}
