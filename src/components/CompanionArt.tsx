/**
 * 2.2.1 "Galactic Ascension" companion artwork: inline SVG, bundled with the app, no image files, no libraries.
 *  - Atlas: a dragon (26 forms by study hours). Body plans: egg → hatchling → drake → crystal dragon → celestial
 *    dragon → galactic dragon → cosmic leviathan → Origin of Eternity. Each body plan is a redesigned creature
 *    (proportions, wings, horns, armour, tail, posture); every form inside a plan adds visible features.
 *  - Nova: a celestial phoenix (11 forms by official results): egg → chick → firebird → prism phoenix → cosmic
 *    phoenix → sovereign phoenix.
 * Everything is drawn with solid fills and hard edges (no blur filters, no fog). Effects sit behind the creature and
 * stay inside the frame. Idle motion is CSS only (transform/opacity) and is switched off by the Animations setting,
 * Reduce motion, the system setting, or `still` (thumbnails).
 */
import { useId, type ReactNode } from 'react';
import type { Rank } from '../../shared/achievements';
import { isAccessory, isAura, type AccessoryId, type AuraId } from '../../shared/cosmetics';
import { ATLAS_STAGES, NOVA_STAGES } from '../../shared/companions';

const INK = '#111827';
const GOLD = ['#fbbf24', '#fef3c7', '#92400e'] as const;
type Colors = readonly [main: string, light: string, dark: string, accent: string];

/** Per-form colours: [body, belly / highlight, outline, accent (horns, flames, gems)]. */
const ATLAS_RANK: Colors[] = [
  ['#f59e0b', '#fdf2dc', '#92400e', '#f97316'], ['#d97706', '#fde7c2', '#7c2d12', '#f97316'], ['#94a3b8', '#f1f5f9', '#334155', '#f97316'],
  ['#eab308', '#fef9c3', '#854d0e', '#f97316'], ['#7dd3fc', '#f0f9ff', '#0c4a6e', '#e2e8f0'], ['#10b981', '#d1fae5', '#064e3b', '#a3e635'],
  ['#3b82f6', '#dbeafe', '#1e3a8a', '#93c5fd'], ['#e11d48', '#ffe4e6', '#881337', '#fb923c'], ['#9333ea', '#f3e8ff', '#3b0764', '#e879f9'],
  ['#38bdf8', '#f0f9ff', '#075985', '#e0f2fe'], ['#334155', '#cbd5e1', '#020617', '#a78bfa'], ['#f59e0b', '#fffbeb', '#78350f', '#fde047'],
  ['#4f46e5', '#e0e7ff', '#1e1b4b', '#a5b4fc'], ['#fbbf24', '#fffbeb', '#713f12', '#ffffff'], ['#f97316', '#fff7ed', '#7c2d12', '#fde047'],
  ['#c026d3', '#fae8ff', '#4a044e', '#f0abfc'], ['#4338ca', '#c7d2fe', '#1e1b4b', '#22d3ee'], ['#6d28d9', '#ede9fe', '#2e1065', '#fbbf24'],
  ['#0284c7', '#e0f2fe', '#082f49', '#a5f3fc'], ['#4c1d95', '#e9d5ff', '#09090b', '#f472b6'], ['#0d9488', '#ccfbf1', '#042f2e', '#fbbf24'],
  ['#e7e5e4', '#fffbeb', '#78350f', '#fbbf24'], ['#db2777', '#fce7f3', '#500724', '#fde047'], ['#7c3aed', '#ede9fe', '#2e1065', '#67e8f9'],
  ['#0891b2', '#cffafe', '#083344', '#f0abfc'], ['#1e1b4b', '#fef3c7', '#d97706', '#f0abfc'],
];
const NOVA_RANK: Colors[] = [
  ['#fb923c', '#fff7ed', '#9a3412', '#fde047'], ['#f97316', '#ffedd5', '#9a3412', '#fde047'], ['#f59e0b', '#fef3c7', '#92400e', '#fb7185'],
  ['#0ea5e9', '#e0f2fe', '#0c4a6e', '#fde047'], ['#eab308', '#fefce8', '#713f12', '#f97316'], ['#22d3ee', '#ecfeff', '#164e63', '#e0f2fe'],
  ['#c026d3', '#fae8ff', '#4a044e', '#67e8f9'], ['#4f46e5', '#e0e7ff', '#1e1b4b', '#fbbf24'], ['#db2777', '#fdf2f8', '#500724', '#fde047'],
  ['#6d28d9', '#ede9fe', '#2e1065', '#fbbf24'], ['#0e7490', '#ecfeff', '#042f2e', '#fbbf24'],
];
/** Alternative tints (free; unlocked by forms). 'ember' / 'solar' mean "rank colours". */
const ATLAS_ALT: Record<string, readonly [string, string, string]> = { jade: ['#10b981', '#d1fae5', '#064e3b'], midnight: ['#4f46e5', '#e0e7ff', '#1e1b4b'], aurora: ['#06b6d4', '#fae8ff', '#164e63'] };
const NOVA_ALT: Record<string, readonly [string, string, string]> = { rose: ['#f43f5e', '#fff1f2', '#881337'], azure: ['#3b82f6', '#eff6ff', '#1e3a8a'], aurora: ['#a855f7', '#f0fdfa', '#581c87'] };
export type AtlasPalette = 'ember' | 'jade' | 'midnight' | 'aurora';
export type NovaPalette = 'solar' | 'rose' | 'azure' | 'aurora';

const star = (x: number, y: number, r: number) => `M${x} ${y - r}L${x + r * 0.28} ${y - r * 0.28}L${x + r} ${y}L${x + r * 0.28} ${y + r * 0.28}L${x} ${y + r}L${x - r * 0.28} ${y + r * 0.28}L${x - r} ${y}L${x - r * 0.28} ${y - r * 0.28}Z`;
const diamond = (x: number, y: number, w: number, h: number) => `M${x} ${y - h}L${x + w} ${y}L${x} ${y + h}L${x - w} ${y}Z`;
const polar = (a: number, r: number, cx = 100, cy = 100): [number, number] => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
/** Deterministic pseudo-random (stable between renders). */
const rnd = (i: number) => { const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
const Mirror = ({ children }: { children: ReactNode }) => <>{children}<g transform="translate(200 0) scale(-1 1)">{children}</g></>;

/* ───────────────────────────── Galactic Ascension effects (behind the creature) ───────────────────────────── */

type Fx = AuraId;
function Effects({ fx, accent, light, gid }: { fx: Set<Fx>; accent: string; light: string; gid: string }) {
  const out: ReactNode[] = [];
  const abs = fx.has('absolute');
  if (fx.has('divine') || abs) out.push(<g key="rays" className="cmp-spin-slow" style={{ transformOrigin: '100px 100px' }}>{Array.from({ length: 16 }, (_, i) => { const a = (i / 16) * Math.PI * 2; const [x1, y1] = polar(a - 0.07, 98); const [x2, y2] = polar(a + 0.07, 98); return <path key={i} d={`M100 100L${x1} ${y1}L${x2} ${y2}Z`} fill={i % 2 ? '#fde68a' : '#fef3c7'} opacity="0.6" />; })}</g>);
  if (fx.has('prismatic') || abs) out.push(<g key="prism" fill="none" strokeWidth="1.8">{['#f43f5e', '#f59e0b', '#facc15', '#22c55e', '#06b6d4', '#6366f1', '#a855f7'].map((c, i) => <circle key={c} cx="100" cy="100" r={96 - i * 2.2} stroke={c} />)}</g>);
  if (fx.has('blackhole') || abs) out.push(<g key="bh"><circle cx="100" cy="92" r="44" fill="#020617" /><circle cx="100" cy="92" r="45" fill="none" stroke="#fde68a" strokeWidth="1.6" /><g className="cmp-spin" style={{ transformOrigin: '100px 92px' }}><ellipse cx="100" cy="92" rx="64" ry="14" fill="none" stroke={`url(#acc${gid})`} strokeWidth="5" strokeDasharray="40 6 18 6" /></g></g>);
  if (fx.has('nebula')) out.push(<g key="neb" className="cmp-spin-slow" style={{ transformOrigin: '100px 100px' }}>{[0, 1, 2].map((i) => <path key={i} d="M100 100 C150 70 190 104 172 142 C162 114 136 104 100 100Z" fill={['#f0abfc', '#c4b5fd', '#67e8f9'][i]} opacity="0.55" transform={`rotate(${i * 120} 100 100)`} />)}</g>);
  if (fx.has('galaxy')) out.push(<g key="gal" className="cmp-spin-slow" style={{ transformOrigin: '100px 100px' }}>{[0, 1, 2, 3].map((i) => <path key={i} d="M100 100 C130 76 172 90 178 122 C160 102 130 98 100 100Z" fill={i % 2 ? '#a5b4fc' : '#f5d0fe'} opacity="0.65" transform={`rotate(${i * 90} 100 100)`} />)}{Array.from({ length: 22 }, (_, i) => { const [x, y] = polar(i * 2.4, 24 + rnd(i) * 68); return <circle key={`s${i}`} cx={x} cy={y} r={rnd(i + 9) * 1.4 + 0.7} fill="#fff" stroke="#6366f1" strokeWidth="0.4" />; })}</g>);
  if (fx.has('constellation') || fx.has('feathers')) {
    const pts: [number, number][] = [[18, 44], [34, 22], [58, 16], [142, 16], [166, 24], [182, 48], [16, 112], [22, 140]];
    out.push(<g key="const" stroke={fx.has('feathers') ? '#f59e0b' : '#6366f1'} strokeWidth="1.1" fill={fx.has('feathers') ? '#fde68a' : '#c7d2fe'}>{pts.map(([x, y], i) => <g key={i}>{i && i !== 3 && i !== 6 ? <line x1={pts[i - 1][0]} y1={pts[i - 1][1]} x2={x} y2={y} /> : null}<path className="cmp-twinkle" style={{ animationDelay: `${(i * 0.31) % 2}s` }} d={star(x, y, i % 3 ? 3.5 : 5)} strokeWidth="0.8" /></g>)}</g>);
  }
  if (fx.has('runes') || fx.has('honor')) {
    const col = fx.has('honor') ? '#16a34a' : accent === '#ffffff' ? '#f59e0b' : accent;
    out.push(<g key="runes" className="cmp-spin-slow" style={{ transformOrigin: '100px 100px' }}><circle cx="100" cy="100" r="90" fill="none" stroke={col} strokeWidth="1.6" /><circle cx="100" cy="100" r="80" fill="none" stroke={col} strokeWidth="1.2" strokeDasharray="2 5" />{Array.from({ length: 12 }, (_, i) => { const [x, y] = polar((i / 12) * Math.PI * 2, 85); return fx.has('honor') ? <ellipse key={i} cx={x} cy={y} rx="2.6" ry="5.5" fill="#22c55e" stroke="#15803d" strokeWidth="0.8" transform={`rotate(${(i / 12) * 360} ${x} ${y})`} /> : <path key={i} d={`M${x - 2.5} ${y + 3}L${x} ${y - 3}L${x + 2.5} ${y + 3}M${x - 2} ${y}H${x + 2}`} stroke={col} strokeWidth="1.4" fill="none" />; })}</g>);
  }
  if (fx.has('ring') || abs) out.push(<ellipse key="ringback" cx="100" cy="128" rx="94" ry="18" fill="none" stroke={`url(#ring${gid})`} strokeWidth="5" />);
  if (fx.has('sparks') || fx.has('dawn')) out.push(<g key="sparks">{Array.from({ length: 9 }, (_, i) => { const [x, y] = polar(-Math.PI * (0.1 + i * 0.1), 82, 100, 124); return <path key={i} className="cmp-twinkle" style={{ animationDelay: `${(i * 0.27) % 2}s` }} d={diamond(x, y, 2.6, 5)} fill={fx.has('dawn') ? '#fdba74' : '#fb923c'} stroke="#c2410c" strokeWidth="0.7" />; })}</g>);
  if (fx.has('wisps')) out.push(<g key="wisps" className="cmp-float">{[[28, 70], [172, 66], [22, 140], [178, 136]].map(([x, y], i) => <path key={i} d={`M${x} ${y + 10} q-8 -10 0 -20 q2 8 6 10 q-2 6 -6 10z`} fill="#34d399" stroke="#047857" strokeWidth="1" />)}</g>);
  if (fx.has('shards') || fx.has('crystals')) out.push(<g key="shards">{[[22, 60, 5, 11], [178, 52, 6, 13], [16, 122, 4, 9], [184, 120, 5, 10], [42, 26, 3.5, 7], [158, 24, 3.5, 7]].map(([x, y, w, h], i) => <g key={i} className="cmp-float" style={{ animationDelay: `${i * 0.4}s` }}><path d={diamond(x, y, w, h)} fill="#e0f2fe" stroke="#0284c7" strokeWidth="1.1" /><path d={`M${x} ${y - h}L${x + w} ${y}L${x} ${y}Z`} fill="#7dd3fc" /></g>)}</g>);
  if (fx.has('planets') || abs) out.push(<g key="planets" className="cmp-spin" style={{ transformOrigin: '100px 100px' }}><circle cx="100" cy="100" r="90" fill="none" stroke={light} strokeWidth="0.8" strokeDasharray="1 4" /><circle cx="190" cy="100" r="7" fill="#f97316" stroke="#7c2d12" strokeWidth="1.2" /><path d="M181 101 q9 -5 18 -1" stroke="#fde68a" strokeWidth="1.6" fill="none" /><circle cx="24" cy="56" r="5" fill="#38bdf8" stroke="#075985" strokeWidth="1.2" /><circle cx="62" cy="182" r="4" fill="#a3e635" stroke="#3f6212" strokeWidth="1" /></g>);
  if (fx.has('lightning')) out.push(<g key="bolt" fill="#fef08a" stroke="#a16207" strokeWidth="1" strokeLinejoin="round">{[[18, 28, 1], [182, 36, -1], [184, 124, -1]].map(([x, y, k], i) => <path key={i} className="cmp-twinkle" style={{ animationDelay: `${i * 0.5}s`, animationDuration: '1.3s' }} d={`M${x} ${y}l${k * 10} 14 l${-k * 5} 1 l${k * 9} 17 l${-k * 15} -19 l${k * 6} -1z`} />)}</g>);
  if (fx.has('flames')) out.push(<g key="flames">{Array.from({ length: 7 }, (_, i) => { const x = 30 + i * 23.3; const h = 16 + (i % 3) * 7; return <path key={i} className="cmp-flicker" style={{ transformOrigin: `${x}px 192px`, animationDelay: `${i * 0.13}s` }} d={`M${x - 7} 194 C${x - 12} ${190 - h * 0.4} ${x - 3} ${192 - h * 0.6} ${x} ${192 - h * 1.3} C${x + 3} ${192 - h * 0.6} ${x + 12} ${190 - h * 0.4} ${x + 7} 194Z`} fill={i % 2 ? '#f472b6' : '#fde047'} stroke="#9d174d" strokeWidth="0.8" />; })}</g>);
  if (fx.has('infinity') || abs) out.push(<path key="inf" d="M100 14 C112 2 134 2 134 14 C134 26 112 26 100 14 C88 2 66 2 66 14 C66 26 88 26 100 14Z" fill="none" stroke={`url(#acc${gid})`} strokeWidth="3.5" />);
  if (fx.has('ascendant')) out.push(<g key="asc">{Array.from({ length: 9 }, (_, i) => { const [x, y] = polar(-Math.PI * (0.15 + i * 0.0875), 88, 100, 104); return <path key={i} className="cmp-twinkle" style={{ animationDelay: `${i * 0.2}s` }} d={star(x, y, i % 2 ? 4 : 6)} fill="#fef3c7" stroke="#b45309" strokeWidth="0.8" />; })}</g>);
  return <>{out}</>;
}
/** The front half of the galactic ring passes in front of the creature's legs. */
const RingFront = ({ gid }: { gid: string }) => <path d="M6 128 A94 18 0 0 0 194 128" fill="none" stroke={`url(#ring${gid})`} strokeWidth="5" />;

/* ───────────────────────────── shared parts ───────────────────────────── */

function Eyes({ cx, cy, gap, size, adult, iris }: { cx: number; cy: number; gap: number; size: number; adult: boolean; iris: string }) {
  return (
    <g className="cmp-blink">
      {[-1, 1].map((k) => {
        const x = cx + k * gap;
        return adult ? (
          <g key={k} transform={`rotate(${k * 8} ${x} ${cy})`}>
            <path d={`M${x - size * 1.15} ${cy + size * 0.1} Q${x} ${cy - size * 1.15} ${x + size * 1.15} ${cy - size * 0.1} Q${x} ${cy + size * 0.95} ${x - size * 1.15} ${cy + size * 0.1}Z`} fill="#fff" stroke={INK} strokeWidth="1.6" />
            <circle cx={x} cy={cy} r={size * 0.62} fill={iris} stroke={INK} strokeWidth="1" />
            <ellipse cx={x} cy={cy} rx={size * 0.2} ry={size * 0.5} fill={INK} />
            <circle cx={x + size * 0.25} cy={cy - size * 0.3} r={size * 0.2} fill="#fff" />
          </g>
        ) : (
          <g key={k}>
            <ellipse cx={x} cy={cy} rx={size * 0.86} ry={size} fill={INK} />
            <circle cx={x} cy={cy + size * 0.32} r={size * 0.5} fill={iris} opacity="0.9" />
            <circle cx={x + size * 0.3} cy={cy - size * 0.38} r={size * 0.36} fill="#fff" />
            <circle cx={x - size * 0.3} cy={cy + size * 0.42} r={size * 0.15} fill="#fff" />
          </g>
        );
      })}
    </g>
  );
}

/** Accessories are drawn in the 120-unit space of 2.2.0 and scaled into the 200-unit frame. */
function Accessory({ id, hx, hy, r, neck, behind }: { id: AccessoryId; hx: number; hy: number; r: number; neck: number; behind: boolean }) {
  const k = 120 / 200; hx *= k; hy *= k; r *= k; neck *= k;
  const g = (c: ReactNode) => <g transform="scale(1.6667)">{c}</g>;
  if (behind) {
    if (id === 'comet') return g(<g className="cmp-spin" style={{ transformOrigin: '60px 60px' }}><circle cx="60" cy="60" r="52" fill="none" stroke="#38bdf8" strokeWidth="1.6" strokeDasharray="1 6" strokeLinecap="round" /><path d={star(107, 48, 5)} fill="#e0f2fe" stroke="#0284c7" strokeWidth="0.8" /><path d="M104 47 q-14 -10 -30 -12" stroke="#38bdf8" strokeWidth="2.2" fill="none" strokeLinecap="round" /></g>);
    if (id === 'constellation') return g(<g stroke="#8b5cf6" strokeWidth="0.8" fill="#ede9fe">{[[14, 28], [28, 16], [44, 24], [84, 14], [100, 26], [108, 44]].map(([x, y], i, a) => <g key={i}>{i && i !== 3 ? <line x1={a[i - 1][0]} y1={a[i - 1][1]} x2={x} y2={y} /> : null}<path className="cmp-twinkle" style={{ animationDelay: `${i * 0.3}s` }} d={star(x, y, 2.6)} /></g>)}</g>);
    if (id === 'halo') return g(<ellipse className="cmp-float" cx={hx} cy={hy - r - 9} rx={r * 0.85} ry="4.5" fill="none" stroke={GOLD[0]} strokeWidth="3" />);
    return null;
  }
  switch (id) {
    case 'scarf':
      return g(<g><path d={`M${hx - r * 0.85} ${neck - 2} Q${hx} ${neck + 6} ${hx + r * 0.85} ${neck - 2} L${hx + r * 0.8} ${neck + 4} Q${hx} ${neck + 12} ${hx - r * 0.8} ${neck + 4}Z`} fill="#ef4444" stroke="#991b1b" strokeWidth="1.2" /><path d={`M${hx + r * 0.4} ${neck + 5} l5 14 l-7 -2z`} fill="#ef4444" stroke="#991b1b" strokeWidth="1.2" /></g>);
    case 'star_pin':
      return g(<path d={star(hx + r * 0.55, neck + 9, 5)} fill={GOLD[0]} stroke={GOLD[2]} strokeWidth="1" />);
    case 'ribbon':
      return g(<g fill="#ec4899" stroke="#9d174d" strokeWidth="1"><path d={`M${hx + r * 0.6} ${hy - r * 0.75} l-9 -6 v12z`} /><path d={`M${hx + r * 0.6} ${hy - r * 0.75} l9 -6 v12z`} /><circle cx={hx + r * 0.6} cy={hy - r * 0.75} r="2.6" /></g>);
    case 'laurel':
      return g(<g fill="#22c55e" stroke="#15803d" strokeWidth="0.8">{[-1, 1].map((s) => [0, 1, 2, 3].map((i) => <ellipse key={`${s}${i}`} cx={hx + s * (r + 2 - i * 1.5)} cy={hy - 2 - i * 6} rx="2.6" ry="5" transform={`rotate(${s * (20 + i * 18)} ${hx + s * (r + 2 - i * 1.5)} ${hy - 2 - i * 6})`} />))}</g>);
    case 'cap':
      return g(<g><path d={`M${hx - r} ${hy - r * 0.78} L${hx} ${hy - r * 1.18} L${hx + r} ${hy - r * 0.78} L${hx} ${hy - r * 0.4}Z`} fill={INK} /><rect x={hx - r * 0.45} y={hy - r * 0.72} width={r * 0.9} height={r * 0.3} fill="#374151" /><path d={`M${hx + r * 0.6} ${hy - r * 0.86} v10`} stroke={GOLD[0]} strokeWidth="1.6" /><circle cx={hx + r * 0.6} cy={hy - r * 0.86 + 11} r="2" fill={GOLD[0]} /></g>);
    case 'crown':
      return g(<path d={`M${hx - 11} ${hy - r + 1} l3 -12 l5 7 l3 -10 l3 10 l5 -7 l3 12z`} fill={GOLD[0]} stroke={GOLD[2]} strokeWidth="1.2" />);
    default:
      return null;
  }
}

function Frame({ label, stage, size, children, still, className, silhouette }: { label: string; stage: number; size: number; children: ReactNode; still?: boolean; className?: string; silhouette?: boolean }) {
  return (
    <svg viewBox="0 0 200 200" width={size} height={size} role="img" aria-label={label} data-stage={stage} className={`companion-art ${still || silhouette ? 'cmp-still' : ''} ${silhouette ? 'cmp-silhouette' : ''} ${className ?? ''}`}>
      {children}
    </svg>
  );
}

function Defs({ gid, c }: { gid: string; c: Colors }) {
  return (
    <defs>
            <linearGradient id={`mem${gid}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={c[0]} /><stop offset="1" stopColor={c[1]} /></linearGradient>
      <linearGradient id={`cos${gid}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#0b1026" /><stop offset="0.55" stopColor={c[0]} /><stop offset="1" stopColor={c[3]} /></linearGradient>
      <linearGradient id={`acc${gid}`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#f97316" /><stop offset="0.5" stopColor="#fef3c7" /><stop offset="1" stopColor="#a855f7" /></linearGradient>
      <linearGradient id={`ring${gid}`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#22d3ee" /><stop offset="0.5" stopColor="#fde68a" /><stop offset="1" stopColor="#e879f9" /></linearGradient>
    </defs>
  );
}

function colorsFor(list: Colors[], s: number, alt: Record<string, readonly [string, string, string]>, palette: string): Colors {
  const base = list[s - 1];
  const a = alt[palette];
  return a ? [a[0], a[1], a[2], base[3]] : base;
}

/** Effects that come with each Atlas form (cumulative). */
export function atlasEffects(s: number): Fx[] {
  // 2.2.2: the Ascended and Absolute forms each get their own curated set instead of every earlier effect at once,
  // so forms 21–26 no longer look alike.
  const top: Record<number, Fx[]> = { 21: ['shards', 'ring', 'planets'], 22: ['divine', 'ring'], 23: ['flames', 'runes'], 24: ['prismatic', 'lightning', 'shards'], 25: ['infinity', 'galaxy', 'ring'], 26: ['absolute', 'runes', 'shards', 'flames'] };
  if (top[s]) return top[s];
  const fx: Fx[] = [];
  if (s >= 10) fx.push('shards');
  if (s >= 12) fx.push('runes');
  if (s >= 13 && s < 17) fx.push('constellation');
  if (s === 16) fx.push('nebula');
  if (s >= 17) fx.push('ring');
  if (s >= 18) fx.push('planets');
  if (s >= 19 && s < 21) fx.push('lightning');
  if (s >= 20) fx.push('blackhole');
  if (s >= 21) fx.push('prismatic');
  if (s >= 22) fx.push('divine');
  if (s >= 23) fx.push('flames');
  if (s >= 25) fx.push('infinity');
  if (s >= 26) fx.push('absolute');
  return fx;
}
/** Effects that come with each Nova form (cumulative). */
export function novaEffects(s: number): Fx[] {
  const fx: Fx[] = [];
  if (s >= 5) fx.push('feathers');
  if (s >= 6) fx.push('crystals');
  if (s === 7) fx.push('nebula');
  if (s >= 8) fx.push('honor');
  if (s >= 10) fx.push('galaxy');
  if (s >= 11) fx.push('ascendant');
  return fx;
}

/* ───────────────────────────── wings ───────────────────────────── */

/** A bat-style wing (left side; mirrored for the right). Shoulder (x, y), reach w, lift h. */
function BatWing({ x, y, w, h, fill, edge, bone, fingers = 3, stars }: { x: number; y: number; w: number; h: number; fill: string; edge: string; bone: string; fingers?: number; stars?: boolean }) {
  const tip: [number, number] = [x - w, y - h];
  const pts = Array.from({ length: fingers }, (_, i) => { const t = (i + 1) / (fingers + 1); return [x - w * (1 - t * 0.6), y - h * (1 - t) + h * 0.3 * t + 6] as [number, number]; });
  let d = `M${x} ${y} Q${x - w * 0.35} ${y - h * 1.05} ${tip[0]} ${tip[1]}`;
  let prev = tip;
  for (const p of pts) { d += ` Q${(prev[0] + p[0]) / 2 + 7} ${(prev[1] + p[1]) / 2 - 1} ${p[0]} ${p[1]}`; prev = p; }
  d += ` Q${x - w * 0.18} ${y + h * 0.12} ${x} ${y + 12}Z`;
  return (
    <g>
      <path d={d} fill={fill} stroke={edge} strokeWidth="2.4" strokeLinejoin="round" />
      {stars && Array.from({ length: 10 }, (_, i) => <path key={i} d={star(x - w * (0.25 + rnd(i) * 0.5), y - h * (0.2 + rnd(i + 3) * 0.55), rnd(i + 7) * 1.8 + 1.4)} fill="#fff" />)}
      {pts.map(([px, py], i) => <path key={i} d={`M${x - w * 0.15} ${y - h * 0.6} L${px} ${py}`} stroke={bone} strokeWidth="1.8" fill="none" strokeLinecap="round" />)}
      <path d={`M${x} ${y} Q${x - w * 0.35} ${y - h * 1.05} ${tip[0]} ${tip[1]}`} stroke={bone} strokeWidth="3.4" fill="none" strokeLinecap="round" />
      <path d={`M${tip[0]} ${tip[1]} l-3 -7 l6 4z`} fill={bone} stroke={edge} strokeWidth="1" />
    </g>
  );
}
function CrystalWing({ x, y, w, h, c, dark }: { x: number; y: number; w: number; h: number; c: [string, string, string]; dark: string }) {
  const P = (a: number, b: number) => `${x - w * a} ${y - h * b}`;
  const facets = [
    [P(0, 0), P(0.42, 0.95), P(0.22, 0.25)],
    [P(0.22, 0.25), P(0.42, 0.95), P(1, 1.02), P(0.6, 0.4)],
    [P(0.22, 0.25), P(0.6, 0.4), P(0.92, 0.12), P(0.38, -0.02)],
    [P(0.38, -0.02), P(0.92, 0.12), P(0.66, -0.25), P(0.16, -0.2)],
    [P(0, 0), P(0.22, 0.25), P(0.38, -0.02), P(0.16, -0.2), `${x} ${y + 14}`],
  ];
  return <g stroke={dark} strokeWidth="1.8" strokeLinejoin="round">{facets.map((f, i) => <path key={i} d={`M${f.join('L')}Z`} fill={c[i % 3]} />)}<path d={`M${P(1, 1.02)}L${P(0.42, 0.95)}`} stroke="#fff" strokeWidth="1.4" /></g>;
}
function FeatherWing({ x, y, w, h, colors, edge, n = 7, tipStars }: { x: number; y: number; w: number; h: number; colors: string[]; edge: string; n?: number; tipStars?: string }) {
  // Two rows of broad feathers fanning from the shoulder: long primaries behind, shorter coverts in front.
  const row = (reach: number, width: number, cols: string[], key: string, stars: boolean) => Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    const a = (-100 - t * 95) * (Math.PI / 180);
    const k = reach * (0.78 + 0.32 * Math.sin(Math.PI * t));
    const ex = x + Math.cos(a) * w * k, ey = y + Math.sin(a) * h * k;
    const len = Math.hypot(ex - x, ey - y) || 1;
    const nx = (-(ey - y) / len) * len * width, ny = ((ex - x) / len) * len * width;
    const mx = x + (ex - x) * 0.55, my = y + (ey - y) * 0.55;
    return (
      <g key={key + i}>
        <path d={`M${x} ${y} Q${mx + nx} ${my + ny} ${ex} ${ey} Q${mx - nx} ${my - ny} ${x} ${y}Z`} fill={cols[i % cols.length]} />
        <path d={`M${x} ${y} L${x + (ex - x) * 0.85} ${y + (ey - y) * 0.85}`} stroke={edge} strokeWidth="1" opacity="0.6" fill="none" />
        {stars && <path d={star(ex, ey, 3.8)} fill={tipStars} strokeWidth="0.8" />}
      </g>
    );
  }).reverse();
  return (
    <g stroke={edge} strokeWidth="1.6" strokeLinejoin="round">
      {row(1, 0.16, colors, 'p', !!tipStars)}
      {row(0.55, 0.2, [colors[colors.length - 1], colors[0]], 'c', false)}
    </g>
  );
}

export interface ArtProps { stage: number; size?: number; title?: string; accessory?: string | null; aura?: string | null; still?: boolean; className?: string; silhouette?: boolean }

/* ───────────────────────────── 2.2.2 signatures for the higher forms ─────────────────────────────
 * Every form from Astravex (Atlas 13) and Crystallion (Nova 6) gets its own emblem behind the creature and its own
 * chest mark, so each higher form is recognisable at a glance instead of differing mainly by colour. Solid fills and
 * hard edges only (no blur, no fog); slow rotation is CSS and stops with the usual animation switches. */

const ring = (r: number, n: number, len: number, cx = 100, cy = 96) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; const [x1, y1] = polar(a, r, cx, cy); const [x2, y2] = polar(a, r + len, cx, cy); return `M${x1} ${y1}L${x2} ${y2}`; }).join('');
const spikes = (r: number, R: number, n: number, cx = 100, cy = 96, rot = 0) => 'M' + Array.from({ length: n * 2 }, (_, i) => { const a = rot + (i / (n * 2)) * Math.PI * 2; const [x, y] = polar(a, i % 2 ? r : R, cx, cy); return `${x} ${y}`; }).join('L') + 'Z';
const spiralArm = (rot: number, cx = 100, cy = 96) => { const pts = Array.from({ length: 18 }, (_, i) => { const t = i / 17; return polar(rot + t * 3.4, 8 + t * 62, cx, cy); }); return 'M' + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L'); };

/** Large emblem behind the creature (frame coordinates). `key` is the form's signature id. */
function Emblem({ id, main, light, dark, accent }: { id: string; main: string; light: string; dark: string; accent: string }) {
  const acc = accent === '#ffffff' ? '#fde68a' : accent;
  switch (id) {
    case 'compass': // Astravex: an eight-point navigator's star
      return <g className="cmp-spin-slow" style={{ transformOrigin: '100px 96px' }}><path d={spikes(18, 74, 4)} fill="#1e1b4b" stroke={light} strokeWidth="2" /><path d={spikes(14, 52, 4, 100, 96, Math.PI / 4)} fill={main} stroke={light} strokeWidth="1.6" opacity="0.9" /></g>;
    case 'sunwheel': // Celestior: a golden sun-wheel halo
      return <g className="cmp-spin-slow" style={{ transformOrigin: '100px 96px' }}><path d={spikes(56, 74, 24)} fill="#fde68a" stroke="#b45309" strokeWidth="1.4" /><circle cx="100" cy="96" r="56" fill="#fef3c7" stroke="#b45309" strokeWidth="2" /><circle cx="100" cy="96" r="46" fill="none" stroke="#f59e0b" strokeWidth="2" strokeDasharray="6 5" /></g>;
    case 'sun': // Solaryx: a burning solar disc with a corona of flames
      return <g><g className="cmp-spin-slow" style={{ transformOrigin: '100px 96px' }}>{Array.from({ length: 12 }, (_, i) => <path key={i} d="M100 96 Q92 50 100 18 Q108 50 100 96Z" fill={i % 2 ? '#fb923c' : '#fde047'} stroke="#9a3412" strokeWidth="1" transform={`rotate(${i * 30} 100 96)`} />)}</g><circle cx="100" cy="96" r="54" fill="#f97316" stroke="#9a3412" strokeWidth="2.4" /><circle cx="100" cy="96" r="42" fill="#fdba74" /><circle cx="82" cy="78" r="8" fill="#fed7aa" /></g>;
    case 'moon': // Nebulon: a great crescent moon over a nebula cloud
      return <g><path d="M70 22 A74 74 0 1 0 170 132 A60 60 0 1 1 70 22Z" fill="#f5d0fe" stroke={dark} strokeWidth="2.4" />{[[150, 34, 6], [168, 66, 4], [40, 150, 5]].map(([x, y, r], i) => <path key={i} className="cmp-twinkle" style={{ animationDelay: `${i * 0.5}s` }} d={star(x, y, r)} fill="#fff" stroke={dark} strokeWidth="0.8" />)}</g>;
    case 'galaxy': // Galaxion: a two-armed spiral galaxy
      return <g className="cmp-spin-slow" style={{ transformOrigin: '100px 96px' }}><circle cx="100" cy="96" r="74" fill="#1e1b4b" stroke={light} strokeWidth="1.6" />{[0, Math.PI].map((r) => <path key={r} d={spiralArm(r)} fill="none" stroke={light} strokeWidth="7" strokeLinecap="round" />)}{[0, Math.PI].map((r) => <path key={`b${r}`} d={spiralArm(r + 0.25)} fill="none" stroke={acc} strokeWidth="2.4" strokeLinecap="round" />)}<circle cx="100" cy="96" r="12" fill="#fef3c7" stroke={acc} strokeWidth="2" /></g>;
    case 'throne': // Astral Sovereign: a star-throne behind the dragon
      return <g><path d="M36 190 L36 70 Q36 26 100 10 Q164 26 164 70 L164 190Z" fill="#2e1065" stroke={GOLD[0]} strokeWidth="3" /><path d="M50 190 L50 76 Q50 40 100 26 Q150 40 150 76 L150 190Z" fill={main} stroke={GOLD[2]} strokeWidth="1.6" />{[[60, 64], [140, 64]].map(([x, y]) => <path key={x} d={star(x, y, 7)} fill={GOLD[0]} stroke={GOLD[2]} strokeWidth="1" />)}<path className="cmp-twinkle" d={star(100, 22, 10)} fill="#fff" stroke={GOLD[2]} strokeWidth="1.2" /></g>;
    case 'planet': // Cosmoryx: a tilted, ringed gas giant
      return <g><g transform="rotate(-18 100 96)"><path d="M18 96 A82 22 0 0 1 182 96" fill="none" stroke="#fde68a" strokeWidth="6" /></g><circle cx="100" cy="96" r="58" fill="#0369a1" stroke="#082f49" strokeWidth="2.4" />{[-30, -12, 8, 26].map((d, i) => <path key={d} d={`M${100 - Math.sqrt(58 * 58 - d * d)} ${96 + d} H${100 + Math.sqrt(58 * 58 - d * d)}`} stroke={i % 2 ? '#7dd3fc' : '#38bdf8'} strokeWidth={i % 2 ? 4 : 7} />)}<g transform="rotate(-18 100 96)"><path d="M18 96 A82 22 0 0 0 182 96" fill="none" stroke="#fde68a" strokeWidth="6" /><path d="M24 96 A76 18 0 0 0 176 96" fill="none" stroke="#f59e0b" strokeWidth="2" /></g></g>;
    case 'void': // Void Emperor: a void gate with a jagged violet rim
      return <g><g className="cmp-spin-slow" style={{ transformOrigin: '100px 96px' }}><path d={spikes(62, 80, 18)} fill="#7e22ce" stroke="#e879f9" strokeWidth="1.6" /></g><circle cx="100" cy="96" r="62" fill="#020617" stroke="#e879f9" strokeWidth="2.4" /><circle cx="100" cy="96" r="50" fill="none" stroke="#6b21a8" strokeWidth="4" strokeDasharray="10 6" /></g>;
    case 'globe': // Universion: a world-sphere with meridians
      return <g><circle cx="100" cy="96" r="70" fill="#134e4a" stroke="#5eead4" strokeWidth="2.4" /><g fill="none" stroke="#5eead4" strokeWidth="1.6">{[24, 48].map((rx) => <ellipse key={rx} cx="100" cy="96" rx={rx} ry="70" />)}{[-44, -22, 0, 22, 44].map((d) => <path key={d} d={`M${100 - Math.sqrt(70 * 70 - d * d)} ${96 + d} H${100 + Math.sqrt(70 * 70 - d * d)}`} />)}</g><g className="cmp-spin" style={{ transformOrigin: '100px 96px' }}><circle cx="100" cy="18" r="6" fill="#fde68a" stroke="#854d0e" strokeWidth="1.2" /></g></g>;
    case 'halo': // Divine Leviathan: a double golden halo and a sunburst
      return <g><path d={spikes(50, 84, 16)} fill="#fef3c7" stroke="#d97706" strokeWidth="1.2" /><circle cx="100" cy="96" r="56" fill="none" stroke={GOLD[0]} strokeWidth="6" /><circle cx="100" cy="96" r="64" fill="none" stroke="#fffbeb" strokeWidth="2" /><ellipse cx="100" cy="24" rx="30" ry="7" fill="none" stroke={GOLD[0]} strokeWidth="4" /></g>;
    case 'clock': // Eternion: the dial of eternity
      return <g><circle cx="100" cy="96" r="72" fill="#500724" stroke="#fbcfe8" strokeWidth="3" /><circle cx="100" cy="96" r="62" fill="none" stroke="#f9a8d4" strokeWidth="1.4" /><path d={ring(62, 12, 9)} stroke="#fde047" strokeWidth="3" /><path d={ring(64, 60, 3)} stroke="#fbcfe8" strokeWidth="1" /><g className="cmp-spin-slow" style={{ transformOrigin: '100px 96px' }}><path d="M100 96 L100 40" stroke="#fde047" strokeWidth="3" strokeLinecap="round" /></g><g className="cmp-spin" style={{ transformOrigin: '100px 96px' }}><path d="M100 96 L144 96" stroke="#fbcfe8" strokeWidth="2" strokeLinecap="round" /></g></g>;
    case 'ascent': // Transcendent Draco: a pillar of light with rising chevrons
      return <g><path d="M70 196 L70 0 L130 0 L130 196Z" fill="#ede9fe" opacity="0.9" /><path d="M82 196 L82 0 L118 0 L118 196Z" fill="#fff" />{[0, 1, 2, 3].map((i) => <path key={i} className="cmp-twinkle" style={{ animationDelay: `${i * 0.3}s` }} d={`M58 ${60 - i * 16} L100 ${36 - i * 16} L142 ${60 - i * 16} L142 ${68 - i * 16} L100 ${44 - i * 16} L58 ${68 - i * 16}Z`} fill={i % 2 ? '#a78bfa' : '#67e8f9'} stroke="#2e1065" strokeWidth="1.2" />)}</g>;
    case 'infinity': // Infinity Sovereign: a vast infinity loop
      return <g><path d="M100 96 C130 46 194 46 194 96 C194 146 130 146 100 96 C70 46 6 46 6 96 C6 146 70 146 100 96Z" fill="#083344" stroke="#67e8f9" strokeWidth="4" /><path d="M100 96 C126 58 182 58 182 96 C182 134 126 134 100 96 C74 58 18 58 18 96 C18 134 74 134 100 96Z" fill="none" stroke="#f0abfc" strokeWidth="2" strokeDasharray="8 5" /></g>;
    case 'genesis': // Origin of Eternity: the cosmic genesis mandorla
      return <g><path d="M100 2 C162 40 162 152 100 194 C38 152 38 40 100 2Z" fill="#0b1026" stroke={GOLD[0]} strokeWidth="3" /><path d="M100 18 C148 50 148 142 100 178 C52 142 52 50 100 18Z" fill="none" stroke="#f0abfc" strokeWidth="1.6" />{Array.from({ length: 16 }, (_, i) => { const [x, y] = polar(i * 2.4, 12 + rnd(i + 40) * 60, 100, 96); return <circle key={i} cx={x} cy={y} r={rnd(i + 3) * 1.4 + 0.8} fill="#fff" />; })}</g>;
    // Nova
    case 'prism':
      return <g className="cmp-spin-slow" style={{ transformOrigin: '100px 96px' }}><path d={spikes(30, 76, 6)} fill="#ecfeff" stroke="#0e7490" strokeWidth="1.8" /><path d={spikes(20, 50, 6, 100, 96, Math.PI / 6)} fill="#a5f3fc" stroke="#0e7490" strokeWidth="1.2" /></g>;
    case 'nebula-moon':
      return <g><path d="M60 26 A72 72 0 1 0 168 120 A58 58 0 1 1 60 26Z" fill="#fae8ff" stroke="#701a75" strokeWidth="2.4" /></g>;
    case 'laurel':
      return <g>{[-1, 1].map((k) => <g key={k}>{Array.from({ length: 9 }, (_, i) => { const a = Math.PI / 2 + k * (0.5 + i * 0.28); const [x, y] = polar(a, 74, 100, 96); return <ellipse key={i} cx={x} cy={y} rx="5" ry="11" fill={i % 2 ? '#22c55e' : '#16a34a'} stroke="#14532d" strokeWidth="1" transform={`rotate(${(a * 180) / Math.PI + 90 * k} ${x} ${y})`} />; })}</g>)}<path d={star(100, 20, 8)} fill={GOLD[0]} stroke={GOLD[2]} strokeWidth="1.2" /></g>;
    case 'eternal-flame':
      return <g><circle cx="100" cy="96" r="66" fill="#500724" stroke="#f9a8d4" strokeWidth="2.4" /><g className="cmp-flicker" style={{ transformOrigin: '100px 150px' }}><path d="M100 30 C130 70 140 110 100 150 C60 110 70 70 100 30Z" fill="#f472b6" stroke="#9d174d" strokeWidth="1.6" /><path d="M100 64 C116 88 120 112 100 138 C80 112 84 88 100 64Z" fill="#fde047" /></g></g>;
    case 'sovereign-galaxy':
      return <g className="cmp-spin-slow" style={{ transformOrigin: '100px 96px' }}><circle cx="100" cy="96" r="76" fill="#2e1065" stroke={GOLD[0]} strokeWidth="2.4" />{[0, (Math.PI * 2) / 3, (Math.PI * 4) / 3].map((r) => <path key={r} d={spiralArm(r)} fill="none" stroke="#c4b5fd" strokeWidth="6" strokeLinecap="round" />)}<circle cx="100" cy="96" r="10" fill="#fde68a" /></g>;
    case 'mandorla':
      return <g><g className="cmp-spin-slow" style={{ transformOrigin: '100px 96px' }}><path d={spikes(60, 90, 20)} fill="#cffafe" stroke="#0e7490" strokeWidth="1.2" /></g><path d="M100 6 C158 40 158 152 100 188 C42 152 42 40 100 6Z" fill="#164e63" stroke={GOLD[0]} strokeWidth="3" /></g>;
  }
  return null;
}

/** Small chest mark on the higher forms (drawn at x, y inside the creature, so it moves with it). */
function ChestMark({ id, x, y, dark, accent }: { id: string; x: number; y: number; dark: string; accent: string }) {
  const acc = accent === '#ffffff' ? '#f59e0b' : accent;
  const disk = <circle cx={x} cy={y} r="10" fill="#fff" stroke={dark} strokeWidth="1.8" />;
  const sym: Record<string, ReactNode> = {
    compass: <path d={spikes(2.4, 8, 4, x, y)} fill={acc} stroke={dark} strokeWidth="0.8" />,
    sunwheel: <path d={spikes(4, 8, 8, x, y)} fill="#f59e0b" stroke={dark} strokeWidth="0.8" />,
    sun: <circle cx={x} cy={y} r="6" fill="#f97316" stroke={dark} strokeWidth="1" />,
    moon: <path d={`M${x - 2} ${y - 7} A7 7 0 1 0 ${x + 6} ${y + 3} A5.5 5.5 0 1 1 ${x - 2} ${y - 7}Z`} fill="#c026d3" stroke={dark} strokeWidth="0.8" />,
    galaxy: <path d={`M${x} ${y} m-6 0 a6 6 0 1 1 6 6 a3.5 3.5 0 1 1 -3.5 -3.5`} fill="none" stroke="#4338ca" strokeWidth="2" strokeLinecap="round" />,
    throne: <path d={`M${x - 7} ${y + 4} l2 -9 l3 4 l2 -6 l2 6 l3 -4 l2 9z`} fill={GOLD[0]} stroke={GOLD[2]} strokeWidth="0.8" />,
    planet: <g><circle cx={x} cy={y} r="5" fill="#0369a1" /><ellipse cx={x} cy={y} rx="9" ry="2.6" fill="none" stroke="#f59e0b" strokeWidth="1.4" transform={`rotate(-18 ${x} ${y})`} /></g>,
    void: <g><ellipse cx={x} cy={y} rx="8" ry="5" fill="#020617" /><circle cx={x} cy={y} r="2.6" fill="#e879f9" /></g>,
    globe: <g fill="none" stroke="#0d9488" strokeWidth="1.2"><circle cx={x} cy={y} r="7" /><ellipse cx={x} cy={y} rx="3" ry="7" /><path d={`M${x - 7} ${y}H${x + 7}`} /></g>,
    halo: <g><ellipse cx={x} cy={y - 4} rx="6" ry="2" fill="none" stroke="#d97706" strokeWidth="1.6" /><path d={`M${x} ${y - 1}v8M${x - 4} ${y + 2}h8`} stroke="#d97706" strokeWidth="2" /></g>,
    clock: <path d={`M${x - 6} ${y - 7}h12l-12 14h12z`} fill="#fbcfe8" stroke="#9d174d" strokeWidth="1.2" strokeLinejoin="round" />,
    ascent: <path d={`M${x - 7} ${y + 2}l7 -6 l7 6 M${x - 7} ${y + 7}l7 -6 l7 6`} fill="none" stroke="#7c3aed" strokeWidth="2.2" strokeLinecap="round" />,
    infinity: <path d={`M${x} ${y} c3 -5 8 -5 8 0 c0 5 -5 5 -8 0 c-3 -5 -8 -5 -8 0 c0 5 5 5 8 0z`} fill="none" stroke="#0891b2" strokeWidth="2" />,
    genesis: <g><path d={`M${x} ${y - 8} C${x + 7} ${y - 3} ${x + 7} ${y + 3} ${x} ${y + 8} C${x - 7} ${y + 3} ${x - 7} ${y - 3} ${x} ${y - 8}Z`} fill="#0b1026" /><path d={star(x, y, 4)} fill="#fde68a" /></g>,
    prism: <path d={diamond(x, y, 5, 8)} fill="#67e8f9" stroke={dark} strokeWidth="1" />,
    'nebula-moon': <path d={`M${x - 2} ${y - 7} A7 7 0 1 0 ${x + 6} ${y + 3} A5.5 5.5 0 1 1 ${x - 2} ${y - 7}Z`} fill="#c026d3" />,
    laurel: <path d={star(x, y, 6)} fill="#16a34a" stroke={dark} strokeWidth="0.8" />,
    'eternal-flame': <path d={`M${x} ${y - 8} C${x + 6} ${y - 2} ${x + 6} ${y + 4} ${x} ${y + 7} C${x - 6} ${y + 4} ${x - 6} ${y - 2} ${x} ${y - 8}Z`} fill="#f472b6" stroke={dark} strokeWidth="0.8" />,
    'sovereign-galaxy': <path d={`M${x - 6} ${y + 4} l2 -9 l2.5 4 l1.5 -6 l1.5 6 l2.5 -4 l2 9z`} fill={GOLD[0]} stroke={GOLD[2]} strokeWidth="0.8" />,
    mandorla: <path d={star(x, y, 7)} fill="#0e7490" />,
  };
  return sym[id] ? <g>{disk}{sym[id]}</g> : null;
}

/** Signature per form (index = form number). */
const ATLAS_SIG: Record<number, string> = { 13: 'compass', 14: 'sunwheel', 15: 'sun', 16: 'moon', 17: 'galaxy', 18: 'throne', 19: 'planet', 20: 'void', 21: 'globe', 22: 'halo', 23: 'clock', 24: 'ascent', 25: 'infinity', 26: 'genesis' };
const NOVA_SIG: Record<number, string> = { 6: 'prism', 7: 'nebula-moon', 8: 'laurel', 9: 'eternal-flame', 10: 'sovereign-galaxy', 11: 'mandorla' };
export const atlasSignature = (s: number): string | null => ATLAS_SIG[s] ?? null;
export const novaSignature = (s: number): string | null => NOVA_SIG[s] ?? null;

/* ───────────────────────────── Atlas: the dragon ───────────────────────────── */

/** Atlas, the study dragon. `stage` 1 (Dragon Egg) … 26 (Origin of Eternity). */
export function AtlasArt({ stage, palette = 'ember', size = 96, title, accessory, aura, still, className, silhouette }: ArtProps & { palette?: string }) {
  const s = Math.max(1, Math.min(ATLAS_STAGES.length, Math.round(stage) || 1));
  const st = ATLAS_STAGES[s - 1];
  const c = colorsFor(ATLAS_RANK, s, ATLAS_ALT, palette);
  const [main, light, dark, accent] = c;
  const gid = useId().replace(/:/g, '');
  const fx = new Set<Fx>(atlasEffects(s));
  const sig = atlasSignature(s);
  if (isAura(aura)) fx.add(aura);
  const acc = isAccessory(accessory) && s >= 2 ? accessory : null;
  const fam = st.family;
  const body = main;
  // Growth inside the frame: hatchlings sit small, later forms fill (and then dominate) the frame.
  const scale = fam === 'egg' ? 1 : fam === 'hatchling' ? 0.62 + (s - 2) * 0.04 : fam === 'drake' ? 0.72 + (s - 6) * 0.03 : fam === 'crystal' ? 0.8 + (s - 10) * 0.025 : fam === 'celestial' ? 0.84 + (s - 13) * 0.02 : fam === 'galactic' ? 0.9 + (s - 17) * 0.015 : 0.96;
  const T = `translate(100 188) scale(${scale}) translate(-100 -188)`;

  let creature: ReactNode;
  let head = { x: 100, y: 96, r: 34, neck: 128 };
  if (fam === 'egg') {
    creature = (
      <g className="cmp-wobble" style={{ transformOrigin: '100px 180px' }}>
        <path d="M100 52 C134 52 150 104 148 132 C146 164 126 182 100 182 C74 182 54 164 52 132 C50 104 66 52 100 52Z" fill="#fdf2dc" stroke={dark} strokeWidth="3" />
        {[[80, 92, 9], [118, 80, 7], [122, 130, 11], [84, 150, 8], [104, 112, 5], [70, 124, 5], [112, 164, 6]].map(([x, y, r], i) => <path key={i} d={diamond(x, y, r, r)} fill={i % 2 ? accent : main} stroke={dark} strokeWidth="1.2" />)}
        <path d="M70 110 L80 104 L88 114 L98 104 L108 116 L118 106 L130 112" fill="none" stroke={dark} strokeWidth="2.4" strokeLinejoin="round" />
        <path d="M74 70 Q80 60 90 58" stroke="#fff" strokeWidth="5" strokeLinecap="round" fill="none" />
      </g>
    );
  } else if (fam === 'hatchling') {
    const wingW = [0, 0, 18, 30, 40, 50][s], wingH = [0, 0, 16, 34, 46, 56][s];
    head = { x: 100, y: 98, r: 36, neck: 132 };
    creature = (
      <g transform={T}>
        <g className="cmp-tail" style={{ transformOrigin: '122px 166px' }}>
          <path d="M118 170 Q162 180 168 148 Q170 132 158 124" fill="none" stroke={dark} strokeWidth="18" strokeLinecap="round" />
          <path d="M118 170 Q162 180 168 148 Q170 132 158 124" fill="none" stroke={main} strokeWidth="13" strokeLinecap="round" />
          {s >= 3 && s < 5 && <path className="cmp-flicker" style={{ transformOrigin: '158px 122px' }} d={`M150 126 Q146 ${110 - s * 3} 160 ${98 - s * 4} Q160 112 172 112 Q170 124 158 130Z`} fill={accent} stroke="#9a3412" strokeWidth="1.4" />}
          {s === 5 && <path d="M158 124 q14 -6 10 -18 q-4 -8 -12 -4 q-6 4 0 9 q4 2 5 -2" fill="none" stroke={dark} strokeWidth="3.5" strokeLinecap="round" />}
        </g>
        {wingW > 0 && <Mirror><g className="cmp-wing" style={{ transformOrigin: '76px 130px' }}><BatWing x={76} y={128} w={wingW} h={wingH} fill={`url(#mem${gid})`} edge={dark} bone={s >= 4 ? accent : dark} fingers={s >= 4 ? 3 : 2} /></g></Mirror>}
        <g className="cmp-breathe">
          <ellipse cx="100" cy="152" rx="36" ry="32" fill={body} stroke={dark} strokeWidth="3" />
          <path d="M100 126 C122 128 124 176 100 180 C76 176 78 128 100 126Z" fill={light} stroke={dark} strokeWidth="1.2" />
          {[0, 1, 2, 3].map((i) => <path key={i} d={`M${88 + i * 0.5} ${140 + i * 9} H${112 - i * 0.5}`} stroke={dark} strokeWidth="1" opacity="0.5" />)}
          {[-1, 1].map((k) => <g key={k}><ellipse cx={100 + k * 22} cy="181" rx="13" ry="7" fill={main} stroke={dark} strokeWidth="2.4" />{[-5, 0, 5].map((d) => <circle key={d} cx={100 + k * 22 + d} cy="185" r="1.8" fill="#fff" stroke={dark} strokeWidth="0.8" />)}<ellipse cx={100 + k * 34} cy="150" rx="7" ry="11" fill={main} stroke={dark} strokeWidth="2.2" transform={`rotate(${-k * 25} ${100 + k * 34} 150)`} /></g>)}
          {s >= 3 && <Mirror><path d={s >= 4 ? 'M76 74 Q62 52 72 36 Q76 54 88 64Z' : 'M78 72 L72 54 L88 66Z'} fill={s >= 4 ? light : accent} stroke={dark} strokeWidth="2" strokeLinejoin="round" /></Mirror>}
          {s >= 4 && <Mirror><path d="M66 96 L48 86 L54 98 L44 106 L66 108Z" fill={accent} stroke={dark} strokeWidth="1.8" strokeLinejoin="round" /></Mirror>}
          <circle cx="100" cy="98" r="36" fill={body} stroke={dark} strokeWidth="3" />
          {s >= 3 && [-1, 0, 1].map((i) => <path key={i} d={`M${100 + i * 10 - 5} ${64 + Math.abs(i) * 2}l5 -${i ? 8 : 11} l5 ${i ? 8 : 11}z`} fill={accent} stroke={dark} strokeWidth="1.6" strokeLinejoin="round" />)}
          {s === 2 && <path d="M72 76 L78 62 L86 70 L94 58 L102 70 L110 58 L118 70 L126 62 L130 78 Q100 66 72 76Z" fill="#fdf2dc" stroke={dark} strokeWidth="2" strokeLinejoin="round" />}
          {s === 5 && <path d="M100 74 q10 0 10 8 q0 7 -8 7 q-6 0 -6 -5 q0 -4 4 -4" fill="none" stroke={dark} strokeWidth="2.4" strokeLinecap="round" />}
          <ellipse cx="100" cy="114" rx="20" ry="12" fill={light} stroke={dark} strokeWidth="1.2" />
          <g fill={dark}><ellipse cx="94" cy="110" rx="2" ry="1.4" /><ellipse cx="106" cy="110" rx="2" ry="1.4" /></g>
          <path d="M92 119 q4 4 8 0 q4 4 8 0" fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" />
          <Eyes cx={100} cy={94} gap={15} size={8.5} adult={false} iris={accent} />
          <ellipse cx="74" cy="110" rx="6" ry="3.4" fill="#fb7185" opacity="0.6" /><ellipse cx="126" cy="110" rx="6" ry="3.4" fill="#fb7185" opacity="0.6" />
        </g>
      </g>
    );
  } else {
    /* Adult dragons: upright, wings spread. The body plan decides wings, horns, armour and tail. */
    const tier = s - 6; // 0 … 20
    const crystal = fam === 'crystal', celestial = fam === 'celestial', galactic = fam === 'galactic', lev = fam === 'leviathan' || fam === 'origin', origin = fam === 'origin';
    const hy = celestial || galactic || lev ? 66 : 74;
    head = { x: 100, y: hy, r: 26, neck: hy + 34 };
    const wingW = Math.min(70, 60 + tier * 1.6), wingH = Math.min(82, 62 + tier * 2);
    const hornLen = 16 + Math.min(tier, 14) * 1.5;
    const coil = 'M64 178 C14 172 14 112 52 112 C80 112 76 148 100 148 C126 148 122 108 150 108 C188 108 190 170 140 180';
    creature = (
      <g transform={T}>
        {lev && <g><path d={coil} fill="none" stroke={dark} strokeWidth="24" strokeLinecap="round" /><path d={coil} fill="none" stroke={main} strokeWidth="18" strokeLinecap="round" /><path d={coil} fill="none" stroke={accent} strokeWidth="2.4" strokeDasharray="4 10" strokeLinecap="round" /></g>}
        {/* extra wing pairs (behind) */}
        {(lev || s >= 18) && <Mirror><g className="cmp-wing" style={{ transformOrigin: '80px 116px', animationDelay: '0.3s' }}>{s >= 22 ? <FeatherWing x={80} y={118} w={wingW * 0.95} h={wingH * 0.5} colors={[light, accent, '#ffffff']} edge={dark} n={6} tipStars="#ffffff" /> : <BatWing x={80} y={120} w={wingW * 0.85} h={wingH * 0.4} fill={`url(#cos${gid})`} edge={dark} bone={accent} stars />}</g></Mirror>}
        {origin && <Mirror><g className="cmp-wing" style={{ transformOrigin: '84px 100px', animationDelay: '0.6s' }}><FeatherWing x={86} y={100} w={wingW * 0.62} h={wingH * 1.05} colors={['#fde68a', '#fffbeb', '#f0abfc']} edge={GOLD[2]} n={6} tipStars="#ffffff" /></g></Mirror>}
        <Mirror>
          <g className="cmp-wing" style={{ transformOrigin: '80px 112px' }}>
            {crystal ? <CrystalWing x={80} y={112} w={wingW} h={wingH} c={s === 11 ? ['#1e293b', '#475569', '#7c3aed'] : s === 12 ? ['#fde68a', '#f59e0b', '#fffbeb'] : ['#e0f2fe', '#7dd3fc', '#bae6fd']} dark={dark} />
              : celestial ? <FeatherWing x={80} y={112} w={wingW} h={wingH} colors={[main, light, accent === '#ffffff' ? '#fde68a' : accent]} edge={dark} n={7 + (s - 13)} tipStars={s >= 14 ? '#ffffff' : undefined} />
              : galactic || lev ? <BatWing x={80} y={112} w={wingW + 4} h={wingH + 2} fill={`url(#cos${gid})`} edge={dark} bone={accent} fingers={4} stars />
              : <BatWing x={80} y={112} w={wingW} h={wingH} fill={s === 9 ? `url(#cos${gid})` : `url(#mem${gid})`} edge={dark} bone={s >= 8 ? accent : dark} fingers={3} stars={s === 9} />}
          </g>
        </Mirror>
        {!lev && <g className="cmp-tail" style={{ transformOrigin: '118px 170px' }}>
          <path d="M112 172 Q168 186 176 150 Q180 128 164 118" fill="none" stroke={dark} strokeWidth="17" strokeLinecap="round" />
          <path d="M112 172 Q168 186 176 150 Q180 128 164 118" fill="none" stroke={main} strokeWidth="12" strokeLinecap="round" />
          {crystal || galactic ? <path d={diamond(162, 110, 8, 14)} fill={crystal ? '#e0f2fe' : accent} stroke={dark} strokeWidth="1.8" /> : celestial ? <g><path d="M164 118 q10 -24 30 -30 q-12 12 -14 30z" fill={accent === '#ffffff' ? '#fde68a' : accent} stroke={dark} strokeWidth="1.4" /><path d={star(190, 88, 5)} fill="#fff" stroke={dark} strokeWidth="1" /></g> : <path d="M164 118 l-8 -16 l20 4z" fill={accent} stroke={dark} strokeWidth="1.8" strokeLinejoin="round" />}
        </g>}
        <g className="cmp-breathe">
          {[-1, 1].map((k) => <g key={k}><ellipse cx={100 + k * 24} cy="164" rx="14" ry="18" fill={body} stroke={dark} strokeWidth="2.6" /><ellipse cx={100 + k * 26} cy="182" rx="13" ry="6.5" fill={main} stroke={dark} strokeWidth="2.2" />{[-6, 0, 6].map((d) => <path key={d} d={`M${100 + k * 26 + d - 2} 186 l2 5 l2 -5z`} fill="#fff" stroke={dark} strokeWidth="0.8" />)}</g>)}
          <path d={`M100 ${hy + 22} C126 ${hy + 28} 132 160 122 176 L78 176 C68 160 74 ${hy + 28} 100 ${hy + 22}Z`} fill={body} stroke={dark} strokeWidth="3" strokeLinejoin="round" />
          <path d={`M100 ${hy + 30} C114 ${hy + 34} 116 162 108 174 L92 174 C84 162 86 ${hy + 34} 100 ${hy + 30}Z`} fill={light} stroke={dark} strokeWidth="1.2" />
          {Array.from({ length: 6 }, (_, i) => <path key={i} d={`M${90 + i * 0.4} ${hy + 46 + i * 11} Q100 ${hy + 50 + i * 11} ${110 - i * 0.4} ${hy + 46 + i * 11}`} fill="none" stroke={dark} strokeWidth="1" opacity="0.55" />)}
          {[-1, 1].map((k) => <ellipse key={k} cx={100 + k * 24} cy={hy + 58} rx="7" ry="14" fill={main} stroke={dark} strokeWidth="2.2" transform={`rotate(${-k * 20} ${100 + k * 24} ${hy + 58})`} />)}
          {(crystal || galactic || lev) && <Mirror><path d={`M76 ${hy + 32} L54 ${hy + 28} L58 ${hy + 46} L72 ${hy + 52}Z`} fill={crystal && s !== 11 ? '#e0f2fe' : s === 11 ? '#7c3aed' : accent} stroke={dark} strokeWidth="2" strokeLinejoin="round" /><path d={`M74 ${hy + 36} L62 ${hy + 34} L64 ${hy + 42}Z`} fill="#fff" opacity="0.85" /></Mirror>}
          {sig ? <ChestMark id={sig} x={100} y={hy + 44} dark={dark} accent={accent} /> : (crystal || galactic || lev || s >= 8) && <g><path d={diamond(100, hy + 44, 7, 10)} fill={crystal ? '#e0f2fe' : galactic || lev ? '#fff' : accent} stroke={dark} strokeWidth="1.8" />{(galactic || lev) && <path className="cmp-twinkle" d={star(100, hy + 44, 5)} fill={accent} />}</g>}
          {s === 11 && <g stroke="#a78bfa" strokeWidth="1.8" fill="none" strokeLinecap="round">{[0, 1, 2].map((i) => <path key={i} d={`M${86 + i * 2} ${hy + 62 + i * 22} l6 6 l-4 6`} />)}</g>}
          {s === 8 && <Mirror><g className="cmp-flicker" style={{ transformOrigin: `78px ${hy + 10}px` }}><path d={`M80 ${hy + 18} Q60 ${hy + 10} 60 ${hy - 6} Q70 ${hy + 4} 76 ${hy + 2} Q66 ${hy - 12} 74 ${hy - 22} Q80 ${hy - 6} 86 ${hy}Z`} fill={accent} stroke="#9a3412" strokeWidth="1.4" /></g></Mirror>}
          {(celestial || lev) && <Mirror><path d={`M80 ${hy + 8} Q58 ${hy + 20} 54 ${hy + 46} Q66 ${hy + 34} 72 ${hy + 40} Q66 ${hy + 24} 84 ${hy + 18}Z`} fill={light} stroke={dark} strokeWidth="1.6" /></Mirror>}
          <Mirror>
            {crystal ? <path d={`M84 ${hy - 18} L${74 - hornLen * 0.2} ${hy - 18 - hornLen} L92 ${hy - 22}Z`} fill={s === 12 ? GOLD[0] : '#e0f2fe'} stroke={dark} strokeWidth="2" strokeLinejoin="round" />
              : celestial || lev ? <g><path d={`M86 ${hy - 18} Q70 ${hy - 28} ${66 - hornLen * 0.4} ${hy - 22 - hornLen} Q76 ${hy - 30} 92 ${hy - 22}Z`} fill={light} stroke={dark} strokeWidth="2" strokeLinejoin="round" /><path d={`M78 ${hy - 26} L68 ${hy - 36}`} stroke={dark} strokeWidth="2.4" strokeLinecap="round" /><circle cx={66 - hornLen * 0.4} cy={hy - 22 - hornLen} r="3.2" fill={accent === '#ffffff' ? '#fde68a' : accent} stroke={dark} /></g>
              : <path d={`M84 ${hy - 16} Q${72 - hornLen * 0.3} ${hy - 20} ${74 - hornLen * 0.35} ${hy - 18 - hornLen} Q80 ${hy - 22} 92 ${hy - 20}Z`} fill={galactic ? accent : light} stroke={dark} strokeWidth="2" strokeLinejoin="round" />}
            {s >= 7 && <path d={`M76 ${hy + 2} L56 ${hy - 6} L62 ${hy + 4} L54 ${hy + 10} L76 ${hy + 12}Z`} fill={s === 7 ? accent : main} stroke={dark} strokeWidth="1.8" strokeLinejoin="round" />}
          </Mirror>
          <path d={`M100 ${hy - 28} C122 ${hy - 28} 128 ${hy - 8} 126 ${hy + 6} C124 ${hy + 22} 114 ${hy + 30} 100 ${hy + 30} C86 ${hy + 30} 76 ${hy + 22} 74 ${hy + 6} C72 ${hy - 8} 78 ${hy - 28} 100 ${hy - 28}Z`} fill={body} stroke={dark} strokeWidth="3" />
          {[-1, 0, 1].map((i) => <path key={i} d={`M${100 + i * 9 - 4} ${hy - 26 + Math.abs(i) * 2}l4 -${i ? 8 : 12} l4 ${i ? 8 : 12}z`} fill={crystal ? '#e0f2fe' : accent === '#ffffff' ? '#fde68a' : accent} stroke={dark} strokeWidth="1.5" strokeLinejoin="round" />)}
          <path d={`M86 ${hy + 10} Q100 ${hy + 4} 114 ${hy + 10} Q116 ${hy + 28} 100 ${hy + 30} Q84 ${hy + 28} 86 ${hy + 10}Z`} fill={light} stroke={dark} strokeWidth="1.4" />
          <g fill={dark}><ellipse cx="94" cy={hy + 14} rx="2.2" ry="1.5" /><ellipse cx="106" cy={hy + 14} rx="2.2" ry="1.5" /></g>
          <path d={`M92 ${hy + 22} q8 4 16 0`} fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" />
          {s === 6 && <g fill="#fff" stroke={dark} strokeWidth="1"><path d={`M93 ${hy + 23} l2 6 l2 -5z`} /><path d={`M103 ${hy + 23} l2 5 l2 -6z`} /></g>}
          {(celestial || lev) && <Mirror><path d={`M86 ${hy + 16} Q66 ${hy + 22} 58 ${hy + 40} Q54 ${hy + 50} 62 ${hy + 54}`} fill="none" stroke={accent === '#ffffff' ? '#fde68a' : accent} strokeWidth="2.2" strokeLinecap="round" /></Mirror>}
          <path d={`M84 ${hy - 6} L96 ${hy - 2} M116 ${hy - 6} L104 ${hy - 2}`} stroke={dark} strokeWidth="2.6" strokeLinecap="round" />
          <Eyes cx={100} cy={hy + 2} gap={12} size={6.2} adult iris={galactic || lev ? '#fde047' : accent === '#ffffff' ? '#f59e0b' : accent} />
          {(s === 12 || celestial || lev) && <path d={diamond(100, hy - 12, 3.5, 5)} fill={accent === '#ffffff' ? '#f59e0b' : accent} stroke={dark} strokeWidth="1" />}
          {(s === 14 || s >= 17) && <path d={`M82 ${hy - 26} l4 -16 l7 9 l7 -15 l7 15 l7 -9 l4 16z`} fill={GOLD[0]} stroke={GOLD[2]} strokeWidth="1.6" strokeLinejoin="round" />}
          {s >= 18 && <g><path d={star(100, hy - 52, 6)} fill="#fff" stroke={GOLD[2]} strokeWidth="1" className="cmp-twinkle" />{origin && [-1, 1].map((k) => <path key={k} d={star(100 + k * 16, hy - 46, 4)} fill="#fde68a" stroke={GOLD[2]} strokeWidth="0.8" />)}</g>}
        </g>
      </g>
    );
  }
  return (
    <Frame label={title ?? `Atlas — ${st.name} (${st.rank})`} stage={s} size={size} still={still} className={className} silhouette={silhouette}>
      <Defs gid={gid} c={c} />
      {!silhouette && <Effects fx={fx} accent={accent} light={light} gid={gid} />}
      {!silhouette && sig && <Emblem id={sig} main={main} light={light} dark={dark} accent={accent} />}
      {acc && <g transform={fam === 'egg' ? undefined : T}><Accessory id={acc} hx={head.x} hy={head.y} r={head.r} neck={head.neck} behind /></g>}
      <ellipse cx="100" cy="190" rx={fam === 'egg' ? 40 : 30 + scale * 26} ry="6" fill="#0f172a" opacity="0.2" />
      {creature}
      {!silhouette && (fx.has('ring') || fx.has('absolute')) && <RingFront gid={gid} />}
      {acc && fam !== 'egg' && <g transform={T}><Accessory id={acc} hx={head.x} hy={head.y} r={head.r} neck={head.neck} behind={false} /></g>}
    </Frame>
  );
}

/* ───────────────────────────── Nova: the celestial phoenix ───────────────────────────── */

/** Nova, the celestial phoenix. `stage` 1 (Starborn Egg) … 11 (Celestial Ascendant). */
export function NovaArt({ stage, palette = 'solar', size = 96, title, preview, accessory, aura, still, className, silhouette }: ArtProps & { palette?: string; preview?: boolean }) {
  const s = Math.max(1, Math.min(NOVA_STAGES.length, Math.round(stage) || 1));
  const st = NOVA_STAGES[s - 1];
  const c = colorsFor(NOVA_RANK, s, NOVA_ALT, palette);
  const [main, light, dark, accent] = c;
  const gid = useId().replace(/:/g, '');
  const fx = new Set<Fx>(novaEffects(s));
  const sig = novaSignature(s);
  if (isAura(aura)) fx.add(aura);
  const acc = isAccessory(accessory) && s >= 2 ? accessory : null;
  const fam = st.family;
  const sil = silhouette || preview;
  const scale = fam === 'egg' ? 1 : fam === 'chick' ? 0.66 + (s - 2) * 0.05 : fam === 'firebird' ? 0.78 + (s - 4) * 0.04 : fam === 'prism' ? 0.86 + (s - 6) * 0.03 : fam === 'cosmic' ? 0.92 + (s - 8) * 0.03 : 0.98;
  const T = `translate(100 188) scale(${scale}) translate(-100 -188)`;
  const body = main;
  let head = { x: 100, y: 92, r: 30, neck: 120 };
  let creature: ReactNode;
  if (fam === 'egg') {
    creature = (
      <g className="cmp-float">
        <path d="M100 56 C132 56 146 104 144 130 C142 160 124 178 100 178 C76 178 58 160 56 130 C54 104 68 56 100 56Z" fill="#1e1b4b" stroke="#0b1026" strokeWidth="3" />
        {Array.from({ length: 14 }, (_, i) => <circle key={i} cx={72 + rnd(i) * 56} cy={76 + rnd(i + 5) * 92} r={rnd(i + 2) * 1.6 + 0.8} fill="#fff" />)}
        <path className="cmp-twinkle" d="M100 100 L106 116 L122 118 L110 128 L114 144 L100 136 L86 144 L90 128 L78 118 L94 116Z" fill={accent} stroke="#b45309" strokeWidth="1.6" />
        <path d="M66 112 L78 106 L84 116 L96 108" fill="none" stroke={main} strokeWidth="2.4" strokeLinejoin="round" />
        <path d="M78 72 Q84 64 94 62" stroke="#c7d2fe" strokeWidth="4" strokeLinecap="round" fill="none" />
      </g>
    );
  } else if (fam === 'chick') {
    head = { x: 100, y: 104, r: 30, neck: 132 };
    creature = (
      <g transform={T}>
        <g className="cmp-tail" style={{ transformOrigin: '100px 170px' }}>{[-1, 0, 1].map((k) => <path key={k} d={`M100 168 Q${100 + k * 26} 186 ${100 + k * 34} ${194 - Math.abs(k) * 10} Q${100 + k * 14} 182 100 176Z`} fill={k ? main : accent} stroke={dark} strokeWidth="1.8" />)}</g>
        <Mirror><g className="cmp-wing" style={{ transformOrigin: '70px 140px' }}><path d={s === 3 ? 'M70 132 Q42 122 34 144 Q48 142 50 154 Q60 146 70 154Z' : 'M70 136 Q50 130 46 148 Q58 146 70 154Z'} fill={main} stroke={dark} strokeWidth="2" strokeLinejoin="round" /></g></Mirror>
        <g className="cmp-breathe">
          <ellipse cx="100" cy="150" rx="34" ry="34" fill={body} stroke={dark} strokeWidth="3" />
          <ellipse cx="100" cy="158" rx="22" ry="22" fill={light} stroke={dark} strokeWidth="1.2" />
          {s === 3 && [[90, 150], [110, 160], [98, 170]].map(([x, y], i) => <path key={i} d={star(x, y, 4.5)} fill={accent} stroke={dark} strokeWidth="0.8" />)}
          {[-1, 1].map((k) => <path key={k} d={`M${100 + k * 14} 182 l${k * 6} 8 M${100 + k * 14} 182 l0 9 M${100 + k * 14} 182 l${-k * 5} 8`} stroke="#b45309" strokeWidth="2.6" strokeLinecap="round" />)}
          <g className="cmp-flicker" style={{ transformOrigin: '100px 76px' }}>{[-1, 0, 1].map((k) => <path key={k} d={`M${100 + k * 9} 78 Q${100 + k * 16} ${60 - (s - 2) * 6} ${100 + k * 6} ${50 - (s - 2) * 8 + Math.abs(k) * 10} Q${100 + k * 2} 64 ${100 - k * 2} 78Z`} fill={k ? accent : '#fde047'} stroke={dark} strokeWidth="1.5" />)}</g>
          <circle cx="100" cy="104" r="30" fill={body} stroke={dark} strokeWidth="3" />
          <path d="M94 112 L106 112 L100 122Z" fill="#fbbf24" stroke="#92400e" strokeWidth="1.6" strokeLinejoin="round" />
          <Eyes cx={100} cy={100} gap={13} size={7.5} adult={false} iris={accent} />
          <ellipse cx="78" cy="114" rx="5" ry="3" fill="#fb7185" opacity="0.6" /><ellipse cx="122" cy="114" rx="5" ry="3" fill="#fb7185" opacity="0.6" />
        </g>
      </g>
    );
  } else {
    const prism = fam === 'prism', cosmic = fam === 'cosmic', sov = fam === 'sovereign';
    const tier = s - 4; // 0 … 7
    head = { x: 100, y: 70, r: 24, neck: 96 };
    const W = 64 + tier * 4, H = 60 + tier * 4;
    const plumes = 5 + Math.min(tier, 4) * 2;
    const wingCols = prism ? ['#ecfeff', '#a5f3fc', light] : cosmic || sov ? [main, accent, light] : [main, accent, '#fde047'];
    creature = (
      <g transform={T}>
        <g className="cmp-tail" style={{ transformOrigin: '100px 150px' }}>
          {Array.from({ length: plumes }, (_, i) => {
            const t = i / (plumes - 1) - 0.5;
            const ex = 100 + t * (120 + tier * 12), ey = 192 - Math.abs(t) * (30 + tier * 6);
            const cx1 = 100 + t * 30, cy1 = 192;
            return (
              <g key={i}>
                <path d={`M96 152 Q${cx1} ${cy1} ${ex} ${ey} Q${cx1 + t * 16} ${cy1 - 12} 104 152Z`} fill={i % 2 ? main : accent} stroke={dark} strokeWidth="1.5" />
                <ellipse cx={ex} cy={ey} rx="6" ry="8" fill={prism ? '#ecfeff' : cosmic || sov ? main : accent} stroke={dark} strokeWidth="1.4" transform={`rotate(${t * 120} ${ex} ${ey})`} />
                <circle cx={ex} cy={ey} r="2.6" fill={cosmic || sov ? '#fde047' : '#fff'} />
              </g>
            );
          })}
        </g>
        {sov && <Mirror><g className="cmp-wing" style={{ transformOrigin: '84px 112px', animationDelay: '0.4s' }}><FeatherWing x={84} y={116} w={W * 0.9} h={H * 0.45} colors={[light, accent]} edge={dark} n={6} tipStars="#ffffff" /></g></Mirror>}
        {s === 11 && <Mirror><g className="cmp-wing" style={{ transformOrigin: '86px 98px', animationDelay: '0.8s' }}><FeatherWing x={88} y={98} w={W * 0.5} h={H * 1.05} colors={['#fde68a', '#ecfeff']} edge={dark} n={5} tipStars="#ffffff" /></g></Mirror>}
        <Mirror>
          <g className="cmp-wing" style={{ transformOrigin: '84px 104px' }}>
            {prism ? <CrystalWing x={84} y={104} w={W} h={H} c={s === 7 ? ['#f5d0fe', '#c026d3', '#a5f3fc'] : ['#ecfeff', '#67e8f9', '#cffafe']} dark={dark} /> : <FeatherWing x={84} y={104} w={W} h={H} colors={wingCols} edge={dark} n={7 + tier} tipStars={cosmic || sov ? '#ffffff' : undefined} />}
          </g>
        </Mirror>
        <g className="cmp-breathe">
          <path d="M100 86 C126 92 130 146 112 166 L88 166 C70 146 74 92 100 86Z" fill={body} stroke={dark} strokeWidth="3" />
          <path d="M100 98 C114 104 116 144 106 160 L94 160 C84 144 86 104 100 98Z" fill={light} stroke={dark} strokeWidth="1.2" />
          {Array.from({ length: 4 }, (_, i) => <path key={i} d={`M${92 + i} ${116 + i * 11} q8 6 ${16 - i * 2} 0`} fill="none" stroke={dark} strokeWidth="1" opacity="0.5" />)}
          {sig && <ChestMark id={sig} x={100} y={118} dark={dark} accent={accent} />}
          {[-1, 1].map((k) => <path key={k} d={`M${100 + k * 8} 164 l${k * 6} 14 M${100 + k * 8} 164 l0 16 M${100 + k * 8} 164 l${-k * 5} 14`} stroke="#b45309" strokeWidth="3" strokeLinecap="round" />)}
          <g className="cmp-flicker" style={{ transformOrigin: '100px 52px' }}>{(s >= 5 ? [-2, -1, 0, 1, 2] : [-1, 0, 1]).map((k) => <path key={k} d={`M${100 + k * 5} 50 Q${100 + k * 14} ${30 - tier * 2} ${100 + k * 12 + (k >= 0 ? 6 : -6)} ${16 - tier * 3 + Math.abs(k) * 7} Q${100 + k * 4} 34 ${100 + k * 2} 50Z`} fill={k % 2 ? accent : '#fde047'} stroke={dark} strokeWidth="1.4" />)}</g>
          <path d="M100 46 C118 46 124 60 124 72 C124 86 112 94 100 94 C88 94 76 86 76 72 C76 60 82 46 100 46Z" fill={body} stroke={dark} strokeWidth="3" />
          <path d="M93 78 L107 78 L100 92Z" fill="#fbbf24" stroke="#92400e" strokeWidth="1.6" strokeLinejoin="round" />
          <Mirror><path d="M80 80 Q70 86 64 96" fill="none" stroke={accent} strokeWidth="2.4" strokeLinecap="round" /></Mirror>
          <Eyes cx={100} cy={70} gap={11} size={5.6} adult iris={cosmic || sov ? '#fde047' : accent} />
          {s >= 5 && <path d={diamond(100, 56, 3, 4.5)} fill={accent} stroke={dark} strokeWidth="1" />}
          {s >= 8 && !sov && <path d="M84 48 Q100 36 116 48" fill="none" stroke="#16a34a" strokeWidth="3" strokeLinecap="round" />}
          {sov && <path d="M82 46 l4 -16 l7 9 l7 -15 l7 15 l7 -9 l4 16z" fill={GOLD[0]} stroke={GOLD[2]} strokeWidth="1.6" strokeLinejoin="round" />}
          {s === 11 && [-1, 0, 1].map((k) => <path key={k} className="cmp-twinkle" style={{ animationDelay: `${k * 0.3}s` }} d={star(100 + k * 16, 16 + Math.abs(k) * 4, k ? 4 : 6)} fill="#fff" stroke={GOLD[2]} strokeWidth="1" />)}
        </g>
      </g>
    );
  }
  return (
    <Frame label={title ?? `Nova — ${st.name} (${st.rank})`} stage={s} size={size} still={still} className={className} silhouette={sil}>
      <Defs gid={gid} c={c} />
      {!sil && <Effects fx={fx} accent={accent} light={light} gid={gid} />}
      {!sil && sig && <Emblem id={sig} main={main} light={light} dark={dark} accent={accent} />}
      {acc && <g transform={fam === 'egg' ? undefined : T}><Accessory id={acc} hx={head.x} hy={head.y} r={head.r} neck={head.neck} behind /></g>}
      <ellipse cx="100" cy="190" rx={36 + scale * 20} ry="6" fill="#0f172a" opacity="0.2" />
      {creature}
      {acc && fam !== 'egg' && <g transform={T}><Accessory id={acc} hx={head.x} hy={head.y} r={head.r} neck={head.neck} behind={false} /></g>}
    </Frame>
  );
}

/* ───────────────────────────── Rank gem ───────────────────────────── */

/** Faceted rank gem in the form's colour with its rank number. */
export function RankGem({ color, n, size = 28, locked, title }: { color: string; n: number; size?: number; locked?: boolean; title?: string }) {
  const c = locked ? '#6b7280' : color;
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} role="img" aria-label={title ?? `Rank ${n}`}>
      <path d="M20 2 L36 12 L36 28 L20 38 L4 28 L4 12Z" fill={c} stroke="#0f172a" strokeWidth="2" strokeLinejoin="round" />
      <path d="M20 2 L36 12 L20 18 L4 12Z" fill="#fff" opacity="0.35" />
      <path d="M20 18 L36 28 L20 38Z" fill="#000" opacity="0.2" />
      <text x="20" y="25" textAnchor="middle" fontSize={n >= 10 ? 13 : 15} fontWeight="800" fill="#fff" stroke="#0f172a" strokeWidth="2.6" paintOrder="stroke" fontFamily="system-ui, sans-serif">{n}</text>
    </svg>
  );
}

/* ───────────────────────────── Achievement medals ───────────────────────────── */

const RANK_COLORS: Record<Rank, [string, string, string]> = {
  bronze: ['#b4733a', '#e8b07a', '#7c4a1e'],
  silver: ['#9aa5b1', '#e5e9ee', '#5b6673'],
  gold: ['#d4a017', '#fde68a', '#8a6508'],
  platinum: ['#7fb8bf', '#dff6f8', '#3e7a82'],
  diamond: ['#38bdf8', '#e0f2fe', '#0369a1'],
  legendary: ['#a855f7', '#f5d0fe', '#6b21a8'],
};

/** Rank medal. Locked medals are grey with a lock. */
export function Medal({ rank, locked, size = 44, label }: { rank: Rank; locked?: boolean; size?: number; label?: string }) {
  const [main, light, dark] = locked ? ['#a3a3a3', '#e5e5e5', '#737373'] : RANK_COLORS[rank];
  return (
    <svg viewBox="0 0 48 56" width={size} height={size * (56 / 48)} role="img" aria-label={label ?? `${rank} medal${locked ? ' (locked)' : ''}`} data-rank={rank} data-locked={locked ? 'true' : 'false'}>
      <path d="M14 2 h8 l4 16 h-8z" fill={locked ? '#d4d4d4' : '#6366f1'} /><path d="M26 2 h8 l-4 16 h-8z" fill={locked ? '#bdbdbd' : '#ec4899'} />
      <circle cx="24" cy="34" r="18" fill={main} stroke={dark} strokeWidth="2" />
      <circle cx="24" cy="34" r="13" fill="none" stroke={light} strokeWidth="1.5" opacity="0.9" />
      {rank === 'diamond' && !locked && <path d="M24 25 l7 7 -7 11 -7 -11z M17 32 h14" fill={light} stroke={dark} strokeWidth="1" />}
      {rank === 'legendary' && !locked && <path d="M16 38 l2 -9 4 4 2 -7 2 7 4 -4 2 9z" fill={light} stroke={dark} strokeWidth="1" />}
      {(rank === 'platinum' || rank === 'gold') && !locked && <path d="M24 26 l2.4 5 5.4.6 -4 3.7 1.1 5.3 -4.9 -2.7 -4.9 2.7 1.1 -5.3 -4 -3.7 5.4 -.6z" fill={light} />}
      {(rank === 'bronze' || rank === 'silver') && !locked && <circle cx="24" cy="34" r="6" fill={light} />}
      {locked && <g fill="#525252"><rect x="18.5" y="33" width="11" height="9" rx="1.5" /><path d="M20.5 33 v-3 a3.5 3.5 0 0 1 7 0 v3" fill="none" stroke="#525252" strokeWidth="2" /></g>}
    </svg>
  );
}
