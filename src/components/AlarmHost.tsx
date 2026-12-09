import { useEffect, useRef, useState } from 'react';
import { AlarmClock, BellOff, Clock } from 'lucide-react';
import { api } from '../lib/api';
import { useNav } from '../lib/nav';
import { useSettings } from '../lib/store';
import { playSound, stopSound, onSoundChange } from '../lib/sound';

type Ring = { key: string; title: string; snoozedUntil?: number };

const TITLES: Record<string, string> = { focus: 'Focus block complete — take a break', break: 'Break is over', pomodoro_done: 'Pomodoro cycles complete' };

/**
 * The one place the study-timer alarm is played (2.1.0). Mounted once for the whole app, so the alarm rings on any
 * page and can always be stopped: here, from the notification (Stop Alarm) and from the menu bar. Stopping the
 * alarm only silences it — the timer, tasks and saved study time are not changed.
 */
export function AlarmHost() {
  const s = useSettings().study_timer;
  const { navigate } = useNav();
  const [ring, setRing] = useState<Ring | null>(null);
  const [playing, setPlaying] = useState(false);
  const seen = useRef(new Set<string>());
  const snooze = useRef<number | null>(null);
  const cfg = useRef(s);
  cfg.current = s;

  useEffect(() => onSoundChange((p) => { setPlaying(p); void api.alarm?.state(p).catch(() => {}); }), []);
  useEffect(() => {
    const offFinish = api.on('timer:finished', (p: any) => {
      // One finish = one alarm, even if the event arrives again (e.g. after waking from sleep).
      const key = `${p?.timer?.run_id ?? ''}:${p?.what}:${p?.timer?.phase ?? ''}:${p?.timer?.cycle ?? ''}`;
      if (seen.current.has(key)) return;
      seen.current.add(key);
      if (snooze.current) clearTimeout(snooze.current);
      setRing({ key, title: TITLES[p?.what] ?? 'Study timer finished' });
      void playSound(cfg.current.sound, cfg.current.volume, cfg.current.repeat_alarm);
    });
    const offStop = api.on('alarm:stop', () => stopSound());
    return () => { offFinish(); offStop(); stopSound(); };
  }, []);

  if (!ring) return null;
  const stop = () => stopSound();
  const dismiss = () => { stopSound(); if (snooze.current) clearTimeout(snooze.current); setRing(null); };
  const doSnooze = () => {
    stopSound();
    const until = Date.now() + 5 * 60000;
    setRing({ ...ring, snoozedUntil: until });
    if (snooze.current) clearTimeout(snooze.current);
    snooze.current = window.setTimeout(() => { setRing((r) => (r ? { ...r, snoozedUntil: undefined } : r)); void playSound(cfg.current.sound, cfg.current.volume, cfg.current.repeat_alarm); }, 5 * 60000);
  };
  return (
    <div role="alertdialog" aria-label="Alarm" data-testid="alarm-banner" className="overlay-root fixed top-3 left-1/2 -translate-x-1/2 z-[100] card shadow-pop px-4 py-2.5 flex flex-wrap items-center gap-2 max-w-[calc(100vw-32px)]">
      <AlarmClock size={18} className={playing ? 'text-danger animate-pulse' : 'text-muted'} />
      <div className="text-[13px] font-medium mr-2">{ring.title}{ring.snoozedUntil && <span className="text-muted font-normal"> · snoozed until {new Date(ring.snoozedUntil).toTimeString().slice(0, 5)}</span>}</div>
      {playing && <button onClick={stop} className="h-8 px-3 rounded-lg bg-danger text-white text-[13px] font-semibold flex items-center gap-1.5"><BellOff size={14} /> Stop Alarm</button>}
      {!ring.snoozedUntil && <button onClick={doSnooze} className="h-8 px-3 rounded-lg border border-line text-[13px] flex items-center gap-1.5"><Clock size={14} /> Snooze 5 min</button>}
      <button onClick={() => (dismiss(), navigate('study'))} className="h-8 px-3 rounded-lg border border-line text-[13px]">Open timer</button>
      <button onClick={dismiss} className="h-8 px-3 rounded-lg text-[13px] text-muted hover:text-ink">Dismiss</button>
    </div>
  );
}
