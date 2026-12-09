import { api } from './api';

export const BUILTIN_SOUNDS = [
  { id: 'chime', label: 'Chime' },
  { id: 'bell', label: 'Bell' },
  { id: 'digital', label: 'Digital beeps' },
  { id: 'soft', label: 'Soft chord' },
  { id: 'marimba', label: 'Marimba' },
];
/** macOS notification sounds (built into macOS; used for system notifications on the Mac). */
export const MAC_SOUNDS = ['Glass', 'Ping', 'Hero', 'Submarine', 'Funk', 'Pop', 'Purr', 'Sosumi', 'Tink', 'Blow', 'Bottle', 'Frog', 'Morse', 'Basso'];

let current: HTMLAudioElement | null = null;
const listeners = new Set<(playing: boolean) => void>();
/** Subscribe to "a sound is playing" changes (used by the global Stop Alarm controls). */
export function onSoundChange(fn: (playing: boolean) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const emit = (v: boolean) => listeners.forEach((f) => f(v));
export const isSoundPlaying = () => !!current;
/** Play an alarm in the app. Custom sounds are stored as private resources; `custom:<resource id>`. */
export async function playSound(id: string, volume = 0.8, repeat = false) {
  stopSound();
  let src = `./sounds/${id}.wav`;
  if (id.startsWith('custom:')) {
    try {
      const f: any = await api.files.readResource(id.slice(7));
      src = `data:${f.mime || 'audio/mpeg'};base64,${f.bytes}`;
    } catch {
      src = './sounds/chime.wav';
    }
  }
  const a = new Audio(src);
  a.volume = Math.max(0, Math.min(1, volume));
  a.loop = repeat;
  current = a;
  a.onended = () => { if (current === a) { current = null; emit(false); } };
  emit(true);
  await a.play().catch(() => { if (current === a) { current = null; emit(false); } });
  if (repeat) setTimeout(() => current === a && stopSound(), 60000);
}
export function stopSound() {
  if (current) {
    current.pause();
    current = null;
    emit(false);
  }
}
