import { describe, it, expect } from 'vitest';
import * as S from '../shared/studytimer';
import { timerSchema } from '../shared/schema';

const T = (p: any = {}) => timerSchema.parse({ id: 'active', created_at: '', updated_at: '2026-01-01T00:00:00.000Z', ...p });
const t0 = Date.parse('2026-12-03T10:00:00Z');
const M = 60000;

describe('study timer', () => {
  it('stopwatch: pause/resume and long gaps use timestamps (sleep, minimise, restart)', () => {
    let t = T(S.start({ mode: 'stopwatch' }, t0));
    expect(S.elapsedMs(t, t0 + 10 * M)).toBe(10 * M);
    t = T({ ...t, ...S.pause(t, t0 + 10 * M) });
    expect(S.elapsedMs(t, t0 + 99 * M)).toBe(10 * M);
    t = T({ ...t, ...S.resume(t, t0 + 20 * M) });
    expect(S.elapsedMs(t, t0 + 25 * M)).toBe(15 * M);
    // "restart": a fresh object rebuilt from the stored record gives the same answer
    expect(S.elapsedMs(T(JSON.parse(JSON.stringify(t))), t0 + 25 * M)).toBe(15 * M);
    // a clock set backwards never produces negative time
    expect(S.elapsedMs(t, t0)).toBeGreaterThanOrEqual(10 * M);
  });
  it('countdown finishes at the target and does not count time after the alarm', () => {
    let t = T(S.start({ mode: 'countdown', target_ms: 25 * M }, t0));
    expect(S.remainingMs(t, t0 + 5 * M)).toBe(20 * M);
    expect(S.isFinished(t, t0 + 25 * M)).toBe(true);
    t = T({ ...t, ...S.finish(t, t0 + 40 * M) });
    expect(t.accumulated_ms).toBe(25 * M);
    expect(() => S.start({ mode: 'countdown' }, t0)).toThrow();
    const ext = T({ ...t, ...S.extend(t, 5 * M) });
    expect(ext.status).toBe('paused');
    expect(S.remainingMs(ext, t0)).toBe(5 * M);
  });
  it('saving a session is idempotent (same id from any device), short runs are discarded', () => {
    const t = T(S.start({ mode: 'stopwatch', subject_id: 'chem', topic: 'Moles' }, t0));
    const a = S.sessionFor(t, t0 + 30 * M)!;
    const b = S.sessionFor(T({ ...t, device_id: 'iphone' }), t0 + 30 * M)!;
    expect(a.id).toBe(b.id);
    expect(a).toMatchObject({ focus_minutes: 30, subject_id: 'chem', topic: 'Moles', session_type: 'stopwatch' });
    expect(S.sessionFor(t, t0 + 10000)).toBeNull();
  });
  it('pomodoro cycles with long breaks and a final stop', () => {
    const cfg = { focus: 25, short_break: 5, long_break: 15, long_every: 2, cycles: 2 };
    let t = T({ ...S.start({ mode: 'pomodoro', target_ms: 25 * M }, t0) });
    t = T({ ...t, ...S.nextPomodoro(t, cfg, t0 + 25 * M, true)! });
    expect([t.phase, t.cycle, t.status, t.target_ms]).toEqual(['short_break', 1, 'running', 5 * M]);
    t = T({ ...t, ...S.nextPomodoro(t, cfg, t0 + 30 * M, false)! });
    expect([t.phase, t.status]).toEqual(['focus', 'paused']);
    t = T({ ...t, ...S.nextPomodoro(t, cfg, t0 + 60 * M, true)! });
    expect([t.phase, t.cycle]).toEqual(['long_break', 2]);
    expect(S.nextPomodoro(t, cfg, t0 + 75 * M, true)).toBeNull();
  });
  it('cross-device: stopping on one device wins over a stale running state', () => {
    const run = T(S.start({ mode: 'stopwatch' }, t0));
    const stopped = T({ ...run, ...S.finish(run, t0 + 10 * M), updated_at: '2026-01-01T00:00:00.000Z' });
    const staleRunning = T({ ...run, updated_at: '2026-01-02T00:00:00.000Z' });
    expect(S.resolveTimer(staleRunning, stopped).status).toBe('finished');
    const newer = T({ ...S.start({ mode: 'stopwatch' }, t0 + M), updated_at: '2026-01-03T00:00:00.000Z' });
    expect(S.resolveTimer(stopped, newer).run_id).toBe(newer.run_id);
  });
});
