/**
 * 2.2.0 study companions. Everything here is derived from records that already exist — nothing is stored except
 * the student's chosen names and looks (settings) and unlock history (achievements table).
 *
 *  - Atlas (dragon) grows with completed, eligible study time. Breaks, cancelled or missed sessions and planned-but-not-done
 *    sessions never count. Overlapping records (a timer that also completed a planned session, a timer saved on two
 *    devices) are merged, so the same minute is never counted twice. Self-reported time (manual logs, sessions marked
 *    done without a timer) counts but is reported separately.
 *  - Nova (a fox-phoenix since 2.2.1) reflects the average subject grade (out of 7) of OFFICIAL semester or annual reports. Interim and
 *    examination reports and estimates never set a permanent stage; the current estimate is only shown as a preview.
 */
import type { FocusLog, StudySession } from './schema';
import { zonedToUtc, todayIn, addDays, startOfWeek } from './dates';
import { hundredths, type ReportPoint } from './gpa';

export interface StudyInterval { start: number; end: number; manual: boolean; subject_id: string | null; exam_id: string | null }

const MAX_MS = 16 * 3600000;

/** Completed, eligible study intervals (UTC ms). */
export function studyIntervals(logs: Pick<FocusLog, 'kind' | 'completed' | 'ended_at' | 'focus_minutes' | 'session_type' | 'subject_id' | 'exam_id'>[], sessions: Pick<StudySession, 'status' | 'start' | 'actual_minutes' | 'subject_id' | 'exam_id'>[], tz: string): StudyInterval[] {
  const out: StudyInterval[] = [];
  for (const l of logs) {
    if ((l as any).deleted_at || l.kind !== 'focus' || !l.completed || !(l.focus_minutes > 0)) continue;
    const end = Date.parse(l.ended_at);
    if (!Number.isFinite(end)) continue;
    out.push({ start: end - Math.min(l.focus_minutes * 60000, MAX_MS), end, manual: l.session_type === 'manual', subject_id: l.subject_id, exam_id: l.exam_id });
  }
  for (const s of sessions) {
    if ((s as any).deleted_at || s.status !== 'completed' || !(s.actual_minutes > 0)) continue;
    const start = zonedToUtc(s.start.slice(0, 10), s.start.slice(11, 16), tz);
    if (!Number.isFinite(start)) continue;
    out.push({ start, end: start + Math.min(s.actual_minutes * 60000, MAX_MS), manual: true, subject_id: s.subject_id, exam_id: s.exam_id });
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Union of intervals (overlaps merged). */
export function mergeIntervals(list: { start: number; end: number }[]): { start: number; end: number }[] {
  const s = [...list].filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  for (const i of s) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ start: i.start, end: i.end });
  }
  return out;
}

const clipMinutes = (merged: { start: number; end: number }[], from: number, to: number) => merged.reduce((n, i) => n + Math.max(0, Math.min(i.end, to) - Math.max(i.start, from)), 0) / 60000;

export interface StudyStats {
  /** Lifetime eligible minutes (overlaps merged). */
  totalMinutes: number;
  /** Of which self-reported (not covered by a timer). */
  manualMinutes: number;
  week: number;
  month: number;
  semester: number | null;
  /** Minutes per local study day (YYYY-MM-DD). */
  byDay: Map<string, number>;
  merged: { start: number; end: number }[];
  intervals: StudyInterval[];
}

/** Local days an interval touches, with minutes (split at local midnight). */
function splitByDay(i: { start: number; end: number }, tz: string, add: (day: string, min: number) => void) {
  let cur = i.start;
  let day = todayIn(tz, cur);
  while (cur < i.end) {
    const next = Math.min(i.end, zonedToUtc(addDays(day, 1), '00:00', tz));
    if (next <= cur) break;
    add(day, (next - cur) / 60000);
    cur = next;
    day = addDays(day, 1);
  }
}

export function studyStats(intervals: StudyInterval[], tz: string, now: number, semester?: { start_date: string; end_date: string } | null): StudyStats {
  const merged = mergeIntervals(intervals);
  const timed = mergeIntervals(intervals.filter((i) => !i.manual));
  const total = clipMinutes(merged, -Infinity, Infinity);
  const today = todayIn(tz, now);
  const wk = zonedToUtc(startOfWeek(today, true), '00:00', tz);
  const mo = zonedToUtc(today.slice(0, 8) + '01', '00:00', tz);
  const byDay = new Map<string, number>();
  for (const i of merged) splitByDay(i, tz, (d, m) => byDay.set(d, (byDay.get(d) ?? 0) + m));
  return {
    totalMinutes: total,
    manualMinutes: Math.max(0, total - clipMinutes(timed, -Infinity, Infinity)),
    week: clipMinutes(merged, wk, now),
    month: clipMinutes(merged, mo, now),
    semester: semester ? clipMinutes(merged, zonedToUtc(semester.start_date, '00:00', tz), Math.min(now, zonedToUtc(addDays(semester.end_date, 1), '00:00', tz))) : null,
    byDay,
    merged,
    intervals,
  };
}

/** The local date on which cumulative study time first reached `minutes` (null if never). */
export function dateReached(stats: Pick<StudyStats, 'merged'>, minutes: number, tz: string): string | null {
  if (minutes <= 0) return stats.merged.length ? todayIn(tz, stats.merged[0].start) : null;
  let acc = 0;
  for (const i of stats.merged) {
    const len = (i.end - i.start) / 60000;
    if (acc + len >= minutes - 1e-9) return todayIn(tz, i.start + (minutes - acc) * 60000 - 1);
    acc += len;
  }
  return null;
}

/* ---------------------------------------------------------------- stages */

export type Rarity = 'Common' | 'Uncommon' | 'Rare' | 'Epic' | 'Legendary' | 'Mythical' | 'Ascended' | 'Absolute';
/** Body plan. A new family is a completely redesigned creature (a "major" evolution). */
export type Family = 'egg' | 'hatchling' | 'drake' | 'crystal' | 'celestial' | 'galactic' | 'leviathan' | 'origin' | 'chick' | 'firebird' | 'prism' | 'cosmic' | 'sovereign';
export interface Stage { n: number; name: string; at: number; rank: string; rarity: Rarity; family: Family; color: string }

export const RARITY_COLOR: Record<Rarity, string> = {
  Common: '#78716c', Uncommon: '#15803d', Rare: '#1d4ed8', Epic: '#7e22ce', Legendary: '#c2410c', Mythical: '#be123c', Ascended: '#0e7490', Absolute: '#111827',
};

const mk = (rows: [string, number, string, Rarity, Family, string][]): Stage[] => rows.map(([name, at, rank, rarity, family, color], i) => ({ n: i + 1, name, at, rank, rarity, family, color }));

/**
 * Atlas: stage by lifetime study hours (2.2.1 "Galactic Ascension": 26 ranks, gradual early steps, a long road to 1,000 h).
 * Hours are never lost: the stage is always recomputed from the same merged study time as before.
 */
export const ATLAS_STAGES: Stage[] = mk([
  ['Dragon Egg', 0, 'Origin', 'Common', 'egg', '#a8a29e'],
  ['Emberling', 10, 'Bronze', 'Common', 'hatchling', '#b45309'],
  ['Pyrix', 20, 'Silver', 'Common', 'hatchling', '#64748b'],
  ['Ignivar', 30, 'Gold', 'Uncommon', 'hatchling', '#ca8a04'],
  ['Vortex', 40, 'Platinum', 'Uncommon', 'hatchling', '#0891b2'],
  ['Venomfang', 50, 'Emerald', 'Uncommon', 'drake', '#059669'],
  ['Azureon', 60, 'Sapphire', 'Rare', 'drake', '#2563eb'],
  ['Inferion', 75, 'Ruby', 'Rare', 'drake', '#e11d48'],
  ['Voidfang', 90, 'Amethyst', 'Rare', 'drake', '#9333ea'],
  ['Crystarion', 100, 'Diamond', 'Epic', 'crystal', '#0ea5e9'],
  ['Nocturion', 125, 'Obsidian', 'Epic', 'crystal', '#334155'],
  ['Aetherion', 150, 'Mythic', 'Epic', 'crystal', '#d97706'],
  ['Astravex', 175, 'Astral', 'Legendary', 'celestial', '#4f46e5'],
  ['Celestior', 200, 'Celestial', 'Legendary', 'celestial', '#eab308'],
  ['Solaryx', 225, 'Stellar', 'Legendary', 'celestial', '#ea580c'],
  ['Nebulon', 250, 'Nebula', 'Legendary', 'celestial', '#c026d3'],
  ['Galaxion', 300, 'Galactic', 'Mythical', 'galactic', '#4338ca'],
  ['Astral Sovereign', 350, 'Galactic Ascendant', 'Mythical', 'galactic', '#6d28d9'],
  ['Cosmoryx', 400, 'Cosmic', 'Mythical', 'galactic', '#0284c7'],
  ['Void Emperor', 450, 'Cosmic Ascendant', 'Mythical', 'galactic', '#581c87'],
  ['Universion', 500, 'Universal', 'Ascended', 'leviathan', '#0d9488'],
  ['Divine Leviathan', 600, 'Divine', 'Ascended', 'leviathan', '#ca8a04'],
  ['Eternion', 700, 'Eternal', 'Ascended', 'leviathan', '#db2777'],
  ['Transcendent Draco', 800, 'Transcendent', 'Ascended', 'leviathan', '#7c3aed'],
  ['Infinity Sovereign', 900, 'Infinity', 'Ascended', 'leviathan', '#0891b2'],
  ['Origin of Eternity', 1000, 'Absolute Ascension', 'Absolute', 'origin', '#111827'],
]);

/**
 * Nova: a celestial phoenix whose stage follows the average grade (out of 7) of OFFICIAL semester or annual reports —
 * academic grades only, never effort grades or estimates. Realistic steps: the top form needs 6.75, not a perfect 7.
 */
export const NOVA_STAGES: Stage[] = mk([
  ['Starborn Egg', 0, 'Origin', 'Common', 'egg', '#a8a29e'],
  ['Solaryx', 3.0, 'Dawn', 'Common', 'chick', '#ea580c'],
  ['Astralyth', 3.5, 'Radiant', 'Uncommon', 'chick', '#d97706'],
  ['Aetheris', 4.0, 'Aether', 'Uncommon', 'firebird', '#0284c7'],
  ['Celestara', 4.5, 'Celestial', 'Rare', 'firebird', '#ca8a04'],
  ['Crystallion', 5.0, 'Crystal', 'Epic', 'prism', '#0ea5e9'],
  ['Nebularis', 5.5, 'Nebula', 'Epic', 'prism', '#c026d3'],
  ['Andromedrix', 6.0, 'Honor', 'Legendary', 'cosmic', '#4f46e5'],
  ['Eternova', 6.25, 'Eternal', 'Legendary', 'cosmic', '#db2777'],
  ['Galactic Sovereign', 6.5, 'Galactic', 'Mythical', 'sovereign', '#6d28d9'],
  ['Celestial Ascendant', 6.75, 'Ascendant', 'Ascended', 'sovereign', '#0e7490'],
]);

/** A "major" evolution: the creature's body plan changes (or the final form). Major ones get the longer sequence. */
export const isMajor = (list: Stage[], n: number) => n > 1 && (list[n - 1].family !== list[n - 2].family || n === list.length);

/** Stage for a value; thresholds compared in whole minutes (Atlas) or hundredths (Nova) so rounding never decides. */
function stageFor(stages: Stage[], value: number, scale: (v: number) => number) {
  let s = stages[0];
  for (const x of stages) if (scale(value) >= scale(x.at)) s = x;
  return s;
}

export interface AtlasState { stage: Stage; next: Stage | null; hours: number; progress: number; toNextHours: number | null }
export function atlasState(totalMinutes: number): AtlasState {
  const minutes = Math.floor(totalMinutes + 1e-9);
  const st = ATLAS_STAGES.reduce((s, x) => (minutes >= x.at * 60 ? x : s), ATLAS_STAGES[0]);
  const next = ATLAS_STAGES[st.n] ?? null;
  const from = st.at * 60;
  return {
    stage: st,
    next,
    hours: minutes / 60,
    progress: next ? Math.min(1, (minutes - from) / (next.at * 60 - from)) : 1,
    toNextHours: next ? (next.at * 60 - minutes) / 60 : null,
  };
}

export const novaStage = (average: number) => stageFor(NOVA_STAGES, average, hundredths);

/** Official reports that set Nova's permanent stage: usable semester or annual reports with a computable average. */
export const novaPoints = (pts: ReportPoint[]) => {
  const years = new Set(pts.filter((p) => p.category === 'semester').map((p) => p.report.academic_year_id));
  // An annual report counts only for a year without semester reports (otherwise it repeats those grades).
  return pts.filter((p) => p.average !== null && (p.category === 'semester' || (p.category === 'annual' && !years.has(p.report.academic_year_id))));
};

export interface NovaState {
  /** Stage from the latest official result (null: no official result yet). */
  current: Stage | null;
  highest: Stage | null;
  latest: ReportPoint | null;
  /** The active semester has no official result yet; the stage shown is from the previous one. */
  awaiting: boolean;
  /** Preview from the current estimate (never permanent). */
  preview: Stage | null;
  previewAverage: number | null;
  next: Stage | null;
}
export function novaState(pts: ReportPoint[], opts: { activeSemesterId: string | null; semesterOf: (p: ReportPoint) => string | null; estimateAverage: number | null }): NovaState {
  const list = novaPoints(pts);
  const latest = list[list.length - 1] ?? null;
  const current = latest ? novaStage(latest.average!) : null;
  const highest = list.reduce<Stage | null>((h, p) => { const s = novaStage(p.average!); return !h || s.n > h.n ? s : h; }, null);
  const awaiting = !!latest && !!opts.activeSemesterId && !list.some((p) => opts.semesterOf(p) === opts.activeSemesterId);
  const preview = opts.estimateAverage !== null ? novaStage(opts.estimateAverage) : null;
  return { current, highest, latest, awaiting, preview, previewAverage: opts.estimateAverage, next: current ? NOVA_STAGES[current.n] ?? null : NOVA_STAGES[1] };
}

/** Free cosmetic palettes, unlocked by stages reached (never bought). */
/** Colour schemes (free). "Rank colours" follow each form's own gem colours; the others are alternative tints. */
export const ATLAS_PALETTES = [{ id: 'ember', name: 'Rank colours', stage: 1 }, { id: 'jade', name: 'Jade', stage: 6 }, { id: 'midnight', name: 'Midnight', stage: 10 }, { id: 'aurora', name: 'Aurora', stage: 16 }] as const;
export const NOVA_PALETTES = [{ id: 'solar', name: 'Rank colours', stage: 1 }, { id: 'rose', name: 'Rose', stage: 4 }, { id: 'azure', name: 'Azure', stage: 7 }, { id: 'aurora', name: 'Aurora', stage: 10 }] as const;

/**
 * Evolution sequence tier. Every new form gets a sequence; a new body plan is "major"; Diamond, Mythic, Galactic
 * Ascendant and Absolute Ascension (and Nova's matching forms) each get their own, escalating sequence.
 */
export type EvolutionTier = 'standard' | 'major' | 'diamond' | 'mythic' | 'galactic' | 'absolute';
export function evolutionTier(kind: 'atlas' | 'nova', n: number): EvolutionTier {
  const special: Record<number, EvolutionTier> = kind === 'atlas' ? { 10: 'diamond', 12: 'mythic', 18: 'galactic', 26: 'absolute' } : { 6: 'diamond', 8: 'mythic', 10: 'galactic', 11: 'absolute' };
  return special[n] ?? (isMajor(kind === 'atlas' ? ATLAS_STAGES : NOVA_STAGES, n) ? 'major' : 'standard');
}

/** Study-hours achievement that unlocks at exactly an Atlas threshold (shown with the evolution). */
export const ATLAS_ACHIEVEMENT_AT: Record<number, string> = { 10: 'getting_serious', 50: 'dedicated_scholar', 100: 'century_club', 250: 'study_master', 500: 'relentless', 1000: 'thousand_hour_club' };

/** The date each Nova form was first reached: the date of the first official report at or above its threshold. */
export function novaDates(pts: ReportPoint[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const p of novaPoints(pts)) {
    const top = novaStage(p.average!).n;
    const d = p.report.issue_date ?? p.report.created_at?.slice(0, 10) ?? null;
    if (!d) continue;
    for (let n = 1; n <= top; n++) if (!out.has(n) || d < out.get(n)!) out.set(n, d);
  }
  return out;
}
