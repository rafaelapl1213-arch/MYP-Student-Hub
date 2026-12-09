/**
 * 2.2.1 cinematic evolution: the current form appears → energy gathers and particles orbit → the silhouette
 * transforms (old and new shapes flicker as it grows) → burst → reveal with the new name, rarity, rank, the
 * milestone, the achievement and what it unlocked.
 * Escalating sequences: Diamond (converging crystal shards), Mythic (rune circles), Galactic Ascendant (galactic ring,
 * orbiting planets, lightning), Absolute Ascension (black hole, prismatic rings, star rays; the longest).
 * Everything is crisp SVG/CSS (no blur). Skippable at any time, instant with Reduce motion or Animations off, muteable;
 * sounds (WebAudio, generated — no audio files) only when the student turned them on.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Volume2, VolumeX, X } from 'lucide-react';
import { Button } from './ui';
import { saveSettings } from '../lib/store';
import type { EvolutionTier } from '../../shared/companions';

type Phase = 'appear' | 'charge' | 'transform' | 'burst' | 'reveal';

let ctx: AudioContext | null = null;
/** Short generated chimes. Never plays unless sounds are on; failures are silent. */
export function playChime(kind: 'evolve' | 'legendary' | 'pet' | 'milestone' | 'charge') {
  try {
    ctx ??= new (window.AudioContext || (window as any).webkitAudioContext)();
    const notes = { pet: [880, 1320], charge: [220, 277, 330, 392, 440], evolve: [523, 659, 784, 1047], milestone: [587, 740, 880, 1175], legendary: [523, 659, 784, 1047, 1319, 1568] }[kind];
    const t0 = ctx.currentTime + 0.02;
    notes.forEach((f, i) => {
      const o = ctx!.createOscillator();
      const g = ctx!.createGain();
      o.type = i % 2 ? 'triangle' : 'sine';
      o.frequency.value = f;
      const t = t0 + i * (kind === 'pet' ? 0.08 : kind === 'charge' ? 0.22 : 0.13);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(kind === 'charge' ? 0.06 : 0.12, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      o.connect(g).connect(ctx!.destination);
      o.start(t);
      o.stop(t + 0.65);
    });
  } catch {
    /* audio unavailable */
  }
}

const reducedMotion = () => document.documentElement.classList.contains('reduce-motion') || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export interface EvolutionInfo {
  kind: 'atlas' | 'nova';
  companion: string; // display name, e.g. "Atlas"
  before: ReactNode; // art of the previous form (still)
  after: ReactNode; // art of the new form (animated)
  afterStill: ReactNode; // art of the new form (still, used as a silhouette)
  stageName: string;
  stageNumber: number;
  stageCount: number;
  rank: string;
  rarity: string;
  rarityColor: string;
  tier: EvolutionTier;
  milestone: string; // e.g. "100 study hours"
  achievement: string | null;
  rewards: string[];
  legendary: boolean;
}

/** Duration multiplier per tier: higher ranks get longer, grander sequences. */
const PACE: Record<EvolutionTier, number> = { standard: 1, major: 1.15, diamond: 1.3, mythic: 1.4, galactic: 1.6, absolute: 2 };
const TITLE: Record<EvolutionTier, string> = { standard: 'Evolution', major: 'Major evolution', diamond: 'Diamond evolution', mythic: 'Mythic evolution', galactic: 'Galactic Ascension', absolute: 'Absolute Ascension' };
const rank = (t: EvolutionTier) => ['standard', 'major', 'diamond', 'mythic', 'galactic', 'absolute'].indexOf(t);

/** Tier stage effects drawn around the creature (300 × 300, crisp shapes only). */
function TierFx({ tier, phase }: { tier: EvolutionTier; phase: Phase }) {
  const r = rank(tier);
  const active = phase === 'charge' || phase === 'transform' || phase === 'reveal';
  if (!active) return null;
  const pt = (a: number, d: number) => [150 + Math.cos(a) * d, 150 + Math.sin(a) * d];
  return (
    <svg className="absolute inset-0 pointer-events-none" viewBox="0 0 300 300" aria-hidden="true">
      {r >= 5 && <g><circle cx="150" cy="150" r="70" fill="#020617" className="evo-in" /><g className="evo-spin-fast" style={{ transformOrigin: '150px 150px' }}><ellipse cx="150" cy="150" rx="118" ry="26" fill="none" stroke="#fde68a" strokeWidth="5" strokeDasharray="50 8 20 8" /></g>{['#f43f5e', '#f59e0b', '#facc15', '#22c55e', '#06b6d4', '#6366f1', '#a855f7'].map((c, i) => <circle key={c} cx="150" cy="150" r={140 - i * 3} fill="none" stroke={c} strokeWidth="2" />)}</g>}
      {r >= 5 && phase === 'reveal' && <g className="evo-spin-slow" style={{ transformOrigin: '150px 150px' }}>{Array.from({ length: 20 }, (_, i) => { const a = (i / 20) * Math.PI * 2; const [x1, y1] = pt(a - 0.05, 150); const [x2, y2] = pt(a + 0.05, 150); return <path key={i} d={`M150 150L${x1} ${y1}L${x2} ${y2}Z`} fill={i % 2 ? '#fde68a' : '#ffffff'} opacity="0.35" />; })}</g>}
      {r >= 4 && <g><ellipse cx="150" cy="176" rx="136" ry="24" fill="none" stroke="#22d3ee" strokeWidth="4" /><ellipse cx="150" cy="176" rx="124" ry="19" fill="none" stroke="#e879f9" strokeWidth="2.5" /><g className="evo-spin" style={{ transformOrigin: '150px 150px' }}><circle cx="282" cy="150" r="10" fill="#f97316" stroke="#7c2d12" strokeWidth="2" /><circle cx="30" cy="96" r="7" fill="#38bdf8" stroke="#075985" strokeWidth="2" /><circle cx="110" cy="280" r="6" fill="#a3e635" stroke="#3f6212" strokeWidth="2" /></g>{[[40, 40, 1], [260, 52, -1], [262, 220, -1]].map(([x, y, k], i) => <path key={i} className="evo-bolt" style={{ animationDelay: `${i * 0.35}s` }} d={`M${x} ${y}l${k * 14} 20 l${-k * 7} 1 l${k * 12} 24 l${-k * 21} -27 l${k * 8} -1z`} fill="#fef08a" stroke="#a16207" strokeWidth="1.5" />)}</g>}
      {r >= 3 && <g className="evo-spin-slow" style={{ transformOrigin: '150px 150px' }}><circle cx="150" cy="150" r="128" fill="none" stroke="#fbbf24" strokeWidth="2" /><circle cx="150" cy="150" r="116" fill="none" stroke="#fbbf24" strokeWidth="1.5" strokeDasharray="3 7" />{Array.from({ length: 16 }, (_, i) => { const [x, y] = pt((i / 16) * Math.PI * 2, 122); return <path key={i} d={`M${x - 4} ${y + 5}L${x} ${y - 5}L${x + 4} ${y + 5}M${x - 3} ${y}H${x + 3}`} stroke="#fde68a" strokeWidth="2" fill="none" />; })}</g>}
      {r >= 2 && <g className={phase === 'reveal' ? 'evo-spin-slow' : 'evo-converge'} style={{ transformOrigin: '150px 150px' }}>{Array.from({ length: 10 }, (_, i) => { const [x, y] = pt((i / 10) * Math.PI * 2 + 0.3, 104); return <path key={i} d={`M${x} ${y - 13}L${x + 7} ${y}L${x} ${y + 13}L${x - 7} ${y}Z`} fill="#e0f2fe" stroke="#0284c7" strokeWidth="2" />; })}</g>}
    </svg>
  );
}

export function EvolutionOverlay({ info, animations, sounds, onDone }: { info: EvolutionInfo; animations: boolean; sounds: boolean; onDone: () => void }) {
  const instant = !animations || reducedMotion();
  const [phase, setPhase] = useState<Phase>(instant ? 'reveal' : 'appear');
  const [muted, setMuted] = useState(!sounds);
  const closeRef = useRef<HTMLButtonElement>(null);
  const k = PACE[info.tier] ?? 1;
  useEffect(() => {
    if (instant) return;
    const at = (ms: number, p: Phase) => setTimeout(() => setPhase(p), ms * k);
    const t = [at(900, 'charge'), at(2500, 'transform'), at(3900, 'burst'), at(4500, 'reveal')];
    return () => t.forEach(clearTimeout);
  }, [instant, k]);
  useEffect(() => {
    if (phase === 'charge' && !muted) playChime('charge');
    if (phase === 'reveal' && !muted) playChime(info.legendary ? 'legendary' : 'evolve');
    if (phase === 'reveal') closeRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onDone();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onDone]);
  const tierRank = rank(info.tier);
  const nParticles = 18 + tierRank * 8;
  const particles = useMemo(() => Array.from({ length: nParticles }, (_, i) => ({ a: `${(i * 360) / nParticles}deg`, d: `${-(110 + (i % 5) * 30)}px`, c: ['#fde68a', '#fbcfe8', '#bae6fd', '#ffffff', '#c4b5fd'][i % 5], delay: `${(i % 4) * 0.05}s` })), [nParticles]);
  const orbit = Array.from({ length: 8 + tierRank * 2 }, (_, i) => i);
  return (
    <div className="overlay-root fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/[0.92] overflow-auto" role="dialog" aria-modal="true" aria-label={`${info.companion} evolved into ${info.stageName}`} data-testid="evolution" data-phase={phase} data-tier={info.tier}>
      <div className="overlay-close fixed z-[71] flex gap-2">
        <button type="button" className="h-[44px] w-[44px] rounded-full bg-white text-slate-900 flex items-center justify-center hover:bg-slate-100" aria-label={muted ? 'Turn evolution sounds on' : 'Mute evolution sounds'} onClick={() => { const m = !muted; setMuted(m); void saveSettings({ gamification: { sounds: !m } }); }}>{muted ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>
        {phase !== 'reveal' && <button type="button" className="h-[44px] px-4 rounded-full bg-white text-slate-900 text-[14px] font-semibold hover:bg-slate-100" onClick={() => setPhase('reveal')} data-testid="evolution-skip">Skip</button>}
        <button type="button" className="h-[44px] w-[44px] rounded-full bg-white text-slate-900 flex items-center justify-center hover:bg-slate-100" aria-label="Close" title="Close (Esc)" onClick={onDone} data-testid="evolution-x"><X size={20} /></button>
      </div>
      <div className="relative w-[420px] max-w-[94vw] text-center text-white">
        <div className="relative mx-auto h-[300px] w-[300px] flex items-center justify-center">
          {!instant && <TierFx tier={info.tier} phase={phase} />}
          {phase === 'charge' && !instant && (
            <>
              <svg className="absolute inset-0 pointer-events-none" viewBox="0 0 300 300" aria-hidden="true">
                {[0, 1, 2].map((i) => <circle key={i} className="evo-charge" style={{ animationDelay: `${i * 0.4}s`, transformOrigin: '150px 150px' }} cx="150" cy="150" r="100" fill="none" stroke="#fde68a" strokeWidth="3" />)}
              </svg>
              <div className="absolute inset-0 evo-orbit" aria-hidden="true">{orbit.map((i) => <span key={i} className="absolute h-2.5 w-2.5 rounded-full" style={{ left: `${50 + Math.cos((i / orbit.length) * Math.PI * 2) * 46}%`, top: `${50 + Math.sin((i / orbit.length) * Math.PI * 2) * 46}%`, background: ['#fde68a', '#bae6fd', '#f0abfc', '#ffffff'][i % 4] }} />)}</div>
            </>
          )}
          {phase === 'appear' && <div className="evo-appear relative">{info.before}</div>}
          {phase === 'charge' && <div className="evo-charging relative">{info.before}</div>}
          {phase === 'transform' && (
            <div className="relative">
              <div className="evo-white evo-morph-out">{info.before}</div>
              <div className="evo-white evo-morph-in absolute inset-0">{info.afterStill}</div>
            </div>
          )}
          {phase === 'burst' && (
            <>
              <div className="evo-white">{info.afterStill}</div>
              <div className="absolute inset-0 rounded-full bg-white evo-flash" />
              {particles.map((p, i) => <span key={i} className="evo-particle" style={{ background: p.c, ['--a' as any]: p.a, ['--d' as any]: p.d, animationDelay: p.delay }} />)}
            </>
          )}
          {phase === 'reveal' && <div className={instant ? 'relative' : 'evo-reveal relative'}>{info.after}</div>}
        </div>
        {phase === 'reveal' ? (
          <div className={instant ? '' : 'animate-in'}>
            <div className="text-[13px] font-bold uppercase tracking-[0.2em] text-amber-300">{TITLE[info.tier]}</div>
            <div className="text-[26px] font-extrabold mt-1 leading-tight" data-testid="evolution-name">{info.companion} became {info.stageName}!</div>
            <div className="mt-2 flex items-center justify-center gap-2 flex-wrap text-[13.5px] font-semibold">
              <span className="inline-flex items-center h-6 px-2.5 rounded-full text-white uppercase tracking-wide text-[12px] font-bold ring-1 ring-white/40" style={{ background: info.rarityColor }}>{info.rarity}</span>
              <span>{info.rank} rank</span><span>·</span><span>Form {info.stageNumber} of {info.stageCount}</span>
            </div>
            <div className="text-[13.5px] text-white mt-1">{info.milestone}</div>
            {info.achievement && <div className="text-[13.5px] mt-1 text-amber-200 font-semibold">🏆 Achievement: {info.achievement}</div>}
            {info.rewards.length > 0 && <ul className="mt-3 text-[13.5px] text-white space-y-0.5">{info.rewards.map((r) => <li key={r}>✨ {r}</li>)}</ul>}
            <Button ref={closeRef} variant="primary" className="mt-5" onClick={onDone} data-testid="evolution-close">Amazing!</Button>
          </div>
        ) : (
          <div className="text-[16px] font-semibold text-white h-[90px]">{phase === 'appear' ? `${info.companion} is ready…` : phase === 'charge' ? 'Energy is gathering…' : phase === 'transform' ? 'Something is changing…' : ''}</div>
        )}
      </div>
    </div>
  );
}
