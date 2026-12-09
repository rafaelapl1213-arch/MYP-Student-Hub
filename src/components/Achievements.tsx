/**
 * Companions and achievements UI (2.2.1 "Galactic Ascension"): the Today companion panel, the full-screen inspection
 * view, the collection (every form, locked or not, with requirements, rarity, unlock dates, equip and replay; auras,
 * colours, accessories, names), grouped celebrations that wait for evolutions, and settings.
 * Everything shown is derived from records; nothing here can be bought and nothing is taken away for a missed day.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Lock, X, Trophy, Sparkles, Info, Maximize2, RotateCcw, Check, ChevronDown } from 'lucide-react';
import { useIsPhone } from '../App';
import { Badge, Button, Card, Input, Modal, Progress, Segmented, Switch, cx } from './ui';
import { AtlasArt, NovaArt, Medal, RankGem } from './CompanionArt';
import { EvolutionOverlay, playChime, type EvolutionInfo } from './Evolution';
import { ACCESSORIES, AURAS, unlockedAccessories, unlockedAuras, encouragement, type AccessoryId, type AuraId } from '../../shared/cosmetics';
import { useAllTable, useLoaded, useSettings, useTimeZone, useNow, useSemester, useSubjects, useSemesterAssessments, saveSettings } from '../lib/store';
import { db } from '../lib/api';
import { useNav } from '../lib/nav';
import { buildContext, evaluateAll, celebrationGroup, ACHIEVEMENTS, ACHIEVEMENT_BY_KEY, CATEGORIES, CATEGORY_NAME, RANK_LABEL, type AchievementDef, type Evaluation } from '../../shared/achievements';
import { atlasState, novaState, novaDates, dateReached, evolutionTier, ATLAS_STAGES, NOVA_STAGES, ATLAS_PALETTES, NOVA_PALETTES, RARITY_COLOR, ATLAS_ACHIEVEMENT_AT, type Stage } from '../../shared/companions';
import { reportSemesterId } from '../../shared/semesters';
import { predictSubject, SCHOOL_MYP_TABLE, type MypRow } from '../../shared/grading';
import { humanDuration } from '../../shared/dates';
import type { Row } from '../../shared/schema';

type Stored = Row<'achievements'>;
type Kind = 'atlas' | 'nova';

/* ------------------------------------------------------------------ state */

export function useGame() {
  const settings = useSettings();
  const tz = useTimeZone();
  const { today } = useNow(60000);
  const reports = useAllTable('reports');
  const years = useAllTable('academic_years');
  const periods = useAllTable('academic_periods');
  const subjects = useAllTable('subjects');
  const assignments = useAllTable('assignments');
  const sessions = useAllTable('study_sessions');
  const logs = useAllTable('focus_logs');
  const exams = useAllTable('exams');
  const stored = useAllTable('achievements');
  const { semester } = useSemester();
  const { active } = useSubjects();
  const semAssessments = useSemesterAssessments();
  const table = (settings.grading.myp_table as MypRow[] | null) ?? SCHOOL_MYP_TABLE;
  const ctx = useMemo(
    () => buildContext({ reports, years, periods, subjects, assignments, sessions, logs, exams }, { tz, now: Date.now(), table, semester }),
    // `today` re-derives the week/month windows when the day changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reports, years, periods, subjects, assignments, sessions, logs, exams, tz, table, semester, today],
  );
  const evals = useMemo(() => evaluateAll(ctx), [ctx]);
  const estimateAverage = useMemo(() => {
    const g = active.map((s) => predictSubject(semAssessments, s, { method: settings.grading.prediction, includeUnclassified: settings.grading.include_unclassified, includeFormativeSupport: settings.grading.include_formative_support }, table).conversion.myp).filter((x): x is number => typeof x === 'number' && x > 0);
    return g.length ? g.reduce((a, b) => a + b, 0) / g.length : null;
  }, [active, semAssessments, settings.grading, table]);
  const atlas = atlasState(ctx.study.totalMinutes);
  const nova = novaState(ctx.points, { activeSemesterId: semester?.id ?? null, semesterOf: (p) => reportSemesterId(p.report, periods as any), estimateAverage });
  const byKey = new Map<string, Stored>();
  for (const r of stored) { const c = byKey.get(r.key); if (!c || r.earned_on < c.earned_on) byKey.set(r.key, r); }
  const g = settings.gamification;
  // Forms reached are never taken away: the highest one ever reached is remembered (synced) and stays equippable.
  const atlasBest = Math.max(g.atlas_best ?? 0, atlas.stage.n);
  const novaBest = Math.max(g.nova_best ?? 0, nova.highest?.n ?? 0, 1);
  const accessories = unlockedAccessories(byKey.keys());
  const auras = unlockedAuras(atlasBest, novaBest);
  // Equipped appearance (any form reached); by default the highest form, so a lower average never shrinks Nova.
  const atlasForm = g.atlas_form && g.atlas_form <= atlasBest ? g.atlas_form : atlas.stage.n;
  const novaForm = g.nova_form && g.nova_form <= novaBest ? g.nova_form : novaBest;
  const atlasAura = g.atlas_aura && auras.has(g.atlas_aura as AuraId) ? g.atlas_aura : null;
  const novaAura = g.nova_aura && auras.has(g.nova_aura as AuraId) ? g.nova_aura : null;
  const atlasDates = useMemo(() => new Map(ATLAS_STAGES.map((s) => [s.n, dateReached(ctx.study, s.at * 60, tz)])), [ctx.study, tz]);
  const novaDateMap = useMemo(() => novaDates(ctx.points), [ctx.points]);
  const lastLog = useMemo(() => logs.filter((l: any) => l.kind === 'focus' && l.completed && !l.deleted_at).sort((a: any, b: any) => b.ended_at.localeCompare(a.ended_at))[0] ?? null, [logs]);
  return { g, ctx, evals, atlas, nova, study: ctx.study, stored: byKey, years, periods, atlasBest, novaBest, accessories, auras, atlasForm, novaForm, atlasAura, novaAura, atlasDates, novaDates: novaDateMap, lastLog };
}
type Game = ReturnType<typeof useGame>;

const accOk = (id: string | null, set: Set<AccessoryId>) => (id && set.has(id as AccessoryId) ? id : null);
const hrs = (m: number) => (m < 60 ? `${Math.round(m)} min` : `${(Math.floor((m / 60) * 10) / 10).toFixed(1)} h`);
const fmtAt = (kind: Kind, at: number) => (kind === 'atlas' ? `${at.toLocaleString('en')} h` : at.toFixed(at * 100 % 10 ? 2 : 1));
const requirement = (kind: Kind, s: Stage) => (s.n === 1 ? (kind === 'atlas' ? 'Where every dragon begins' : 'Where every phoenix begins') : kind === 'atlas' ? `${s.at.toLocaleString('en')} study hours` : `Official average ${fmtAt('nova', s.at)}+`);

/** Art for either companion. */
/**
 * Low-CPU idle animation. Animated SVG is re-rasterised every frame (not GPU-composited), so a companion left on
 * screen would keep a CPU core busy. It animates for a while after it appears, then rests (frozen in place, no
 * jump); hovering, tapping, focusing the window or coming back to the app wakes it again.
 */
function Awake({ children, ms = 15000, className }: { children: ReactNode; ms?: number; className?: string }) {
  const [awake, setAwake] = useState(true);
  const timer = useRef<number | undefined>(undefined);
  const wake = useCallback(() => {
    setAwake(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAwake(false), ms);
  }, [ms]);
  useEffect(() => {
    wake();
    const onVis = () => { if (document.visibilityState === 'visible') wake(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', wake);
    return () => { window.clearTimeout(timer.current); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', wake); };
  }, [wake]);
  return <div className={cx(className, !awake && 'cmp-rest')} data-awake={awake ? 'true' : 'false'} onPointerEnter={wake} onPointerDown={wake}>{children}</div>;
}

function Art({ kind, game, n, size, still, aura, silhouette, title }: { kind: Kind; game: Game; n: number; size: number; still?: boolean; aura?: string | null; silhouette?: boolean; title?: string }) {
  const { g, accessories } = game;
  return kind === 'atlas'
    ? <AtlasArt stage={n} palette={g.atlas_palette} size={size} accessory={accOk(g.atlas_accessory, accessories)} aura={aura} still={still || !g.animations} silhouette={silhouette} title={title} />
    : <NovaArt stage={n} palette={g.nova_palette} size={size} accessory={accOk(g.nova_accessory, accessories)} aura={aura} still={still || !g.animations} silhouette={silhouette} title={title} />;
}

function RarityPill({ s, className }: { s: Stage; className?: string }) {
  return <span className={cx('inline-flex items-center h-5 px-2 rounded-full text-[11px] font-bold uppercase tracking-wide text-white ring-1 ring-black/10 dark:ring-white/30', className)} style={{ background: RARITY_COLOR[s.rarity] }}>{s.rarity}</span>;
}

/** Tap to pet: a hop, a heart, a kind word — and a chime if sounds are on. */
function Pettable({ children, message, sounds, testid }: { children: ReactNode; message: () => string; sounds: boolean; testid?: string }) {
  const [say, setSay] = useState<string | null>(null);
  const [hop, setHop] = useState(0);
  useEffect(() => {
    if (!say) return;
    const t = setTimeout(() => setSay(null), 3800);
    return () => clearTimeout(t);
  }, [say, hop]);
  return (
    <div className="relative inline-block">
      <button type="button" className="rounded-2xl focus-visible:ring-2 ring-accent" aria-label="Pet your companion" data-testid={testid} onClick={(e) => { e.stopPropagation(); setHop((h) => h + 1); setSay(message()); if (sounds) playChime('pet'); }}>
        <div key={hop} className={hop ? 'cmp-hopping' : ''}>{children}</div>
        {say && <span className="absolute top-1 left-1/2 -translate-x-1/2 text-[18px] pointer-events-none animate-in" aria-hidden="true">💛</span>}
      </button>
      {say && <div role="status" className="absolute z-10 left-1/2 -translate-x-1/2 top-2 w-max max-w-[240px] rounded-xl bg-panel border border-line shadow-pop px-2.5 py-1.5 text-[12.5px] font-medium text-ink animate-in" data-testid="companion-says">{say}</div>}
    </div>
  );
}

/** A form-specific reaction (free, just for fun). */
function reaction(kind: Kind, s: Stage, name: string) {
  const fam = s.family;
  if (kind === 'atlas') {
    if (fam === 'egg') return `*wobble wobble* ${name} is warm and listening.`;
    if (fam === 'hatchling') return `${name} puffs a tiny ${s.rank.toLowerCase()} spark!`;
    if (fam === 'drake') return `${name} spreads its wings proudly.`;
    if (fam === 'crystal') return `${name}'s crystals ring like bells.`;
    return `${name} hums with starlight.`;
  }
  if (fam === 'egg') return `${name}'s star glows a little brighter.`;
  if (fam === 'chick') return `${name} chirps and flaps happily!`;
  return `${name} trails sparks of ${s.rank.toLowerCase()} light.`;
}

/* ------------------------------------------------------------- evolution */

function evolutionInfo(kind: Kind, game: Game, from: number, to: number, replay: boolean): EvolutionInfo {
  const list = kind === 'atlas' ? ATLAS_STAGES : NOVA_STAGES;
  const st = list[to - 1];
  const prev = list[Math.max(0, from - 1)];
  const g = game.g;
  const rewards: string[] = [];
  if (!replay) {
    rewards.push(`${st.name} added to your collection`);
    for (const a of AURAS) if (a.companion === kind && a.stage > from && a.stage <= to) rewards.push(`Aura unlocked: ${a.name}`);
    for (const p of kind === 'atlas' ? ATLAS_PALETTES : NOVA_PALETTES) if (p.stage > from && p.stage <= to && p.stage > 1) rewards.push(`Colours unlocked: ${p.name}`);
    if (kind === 'atlas') for (const a of ACCESSORIES) { const h = Number(/^(\d+) study hours$/.exec(a.hint)?.[1]); if (h > prev.at && h <= st.at) rewards.push(`Accessory unlocked: ${a.name}`); }
  }
  const achKey = kind === 'atlas' ? ATLAS_ACHIEVEMENT_AT[st.at] : undefined;
  return {
    kind,
    companion: kind === 'atlas' ? g.atlas_name : g.nova_name,
    stageName: st.name, stageNumber: st.n, stageCount: list.length,
    rank: st.rank, rarity: st.rarity, rarityColor: RARITY_COLOR[st.rarity],
    tier: evolutionTier(kind, st.n),
    legendary: evolutionTier(kind, st.n) !== 'standard' && evolutionTier(kind, st.n) !== 'major',
    milestone: requirement(kind, st),
    achievement: achKey ? ACHIEVEMENT_BY_KEY.get(achKey)?.name ?? null : null,
    rewards,
    before: <Art kind={kind} game={game} n={Math.max(1, from)} size={240} still />,
    after: <Art kind={kind} game={game} n={st.n} size={240} />,
    afterStill: <Art kind={kind} game={game} n={st.n} size={240} still />,
  };
}

/** Set while an evolution is waiting or playing: achievement cards wait until it has finished. */
const EvoBusyCtx = createContext(false);

/**
 * Plays the evolution sequence once per new form (per account: the highest celebrated form is a synced setting).
 * Upgrading records the current forms silently, so nobody gets a burst of old evolutions. Several forms gained at
 * once play as one sequence to the newest form.
 */
function EvolutionWatcher({ replayOf, onReplayDone, onBusy }: { replayOf: { kind: Kind; n: number } | null; onReplayDone: () => void; onBusy: (b: boolean) => void }) {
  const game = useGame();
  const replay = replayOf ? evolutionInfo(replayOf.kind, game, Math.max(1, replayOf.n - 1), replayOf.n, true) : null;
  const { g, atlas, novaBest } = game;
  const [showing, setShowing] = useState<EvolutionInfo | null>(null);
  const novaNow = game.nova.highest?.n ?? 0;
  // Celebrated in this session (the synced setting can take a moment to come back).
  const done = useRef({ atlas: 0, nova: 0 });
  // Decide only once every record the forms depend on has loaded (otherwise the first render looks like "Egg").
  const ready = useLoaded('focus_logs', 'study_sessions', 'reports', 'academic_years', 'academic_periods', 'achievements');
  // Never interrupts: a new form waits until the student is on Today with no other dialog open.
  const { route } = useNav();
  const [calm, setCalm] = useState(false);
  useEffect(() => {
    const check = () => setCalm(route.page === 'today' && !document.querySelector('[role="dialog"]:not([data-testid="evolution"])'));
    check();
    const t = setInterval(check, 1500);
    return () => clearInterval(t);
  }, [route.page]);
  const atlasSeen = Math.max(g.atlas_best ?? 0, done.current.atlas);
  const novaSeen = Math.max(g.nova_best ?? 0, done.current.nova);
  const pending = g.enabled && ready && g.atlas_best !== null && g.nova_best !== null && (atlas.stage.n > atlasSeen || novaNow > novaSeen);
  useEffect(() => onBusy(!!showing || !!replay || pending), [showing, replay, pending, onBusy]);
  useEffect(() => {
    if (!g.enabled || !ready) return;
    if (g.atlas_best === null || g.nova_best === null) {
      void saveSettings({ gamification: { atlas_best: g.atlas_best ?? atlas.stage.n, nova_best: g.nova_best ?? Math.max(1, novaNow) } });
      return;
    }
    if (showing || !calm) return;
    if (atlas.stage.n > atlasSeen) return setShowing(evolutionInfo('atlas', game, atlasSeen, atlas.stage.n, false));
    if (novaNow > novaSeen) setShowing(evolutionInfo('nova', game, novaSeen, novaNow, false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, calm, g.enabled, g.atlas_best, g.nova_best, atlas.stage.n, novaNow, novaBest, showing]);
  const info = replay ?? showing;
  if (!info) return null;
  return (
    <EvolutionOverlay
      info={info}
      animations={g.animations}
      sounds={g.sounds}
      onDone={() => {
        if (replay) return onReplayDone();
        if (info.kind === 'nova') {
          done.current.nova = Math.max(done.current.nova, info.stageNumber);
          void saveSettings({ gamification: { nova_best: Math.max(g.nova_best ?? 1, info.stageNumber) } });
        } else {
          done.current.atlas = Math.max(done.current.atlas, info.stageNumber);
          void saveSettings({ gamification: { atlas_best: Math.max(g.atlas_best ?? 1, info.stageNumber) } });
        }
        setShowing(null);
      }}
    />
  );
}

/* ------------------------------------------------------- providers */

type CollectionTab = 'companions' | 'achievements';
const CollectionCtx = createContext<(tab?: CollectionTab) => void>(() => {});
export const useCollection = () => useContext(CollectionCtx);
const ReplayCtx = createContext<(kind: Kind, n: number) => void>(() => {});
const InspectCtx = createContext<(kind: Kind) => void>(() => {});

export function CollectionProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<null | CollectionTab>(null);
  const [inspect, setInspect] = useState<Kind | null>(null);
  const [replay, setReplay] = useState<{ kind: Kind; n: number } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <CollectionCtx.Provider value={(t = 'companions') => setOpen(t)}>
      <ReplayCtx.Provider value={(kind, n) => setReplay({ kind, n })}>
        <InspectCtx.Provider value={setInspect}>
          <EvoBusyCtx.Provider value={busy}>
            {children}
            {open && <Collection initial={open} onClose={() => setOpen(null)} />}
            {inspect && <Inspect kind={inspect} onClose={() => setInspect(null)} />}
            <Celebrations onOpen={() => setOpen('achievements')} />
            <EvolutionWatcher replayOf={replay} onBusy={setBusy} onReplayDone={() => setReplay(null)} />
          </EvoBusyCtx.Provider>
        </InspectCtx.Provider>
      </ReplayCtx.Provider>
    </CollectionCtx.Provider>
  );
}

/* ------------------------------------------------------- Today panel */

/** One companion on the Today panel: large art that grows with each form, clear name, rank, rarity and progress. */
function CompanionCard({ kind, game, compact }: { kind: Kind; game: Game; compact?: boolean }) {
  const [more, setMore] = useState(false);
  const { g, atlas, nova, study, atlasForm, novaForm, atlasAura, novaAura, novaBest } = game;
  const inspect = useContext(InspectCtx);
  const open = useCollection();
  const seed = useRef(Math.floor(Math.random() * 1000));
  const list = kind === 'atlas' ? ATLAS_STAGES : NOVA_STAGES;
  const n = kind === 'atlas' ? atlasForm : novaForm;
  const shown = list[n - 1];
  const real = kind === 'atlas' ? atlas.stage : list[novaBest - 1];
  const next = kind === 'atlas' ? atlas.next : NOVA_STAGES[novaBest] ?? null;
  // The companion visibly grows: the panel art scales from 150 px (first form) to 230 px (final form).
  const size = Math.round(150 + 80 * ((n - 1) / (list.length - 1)));
  const name = kind === 'atlas' ? g.atlas_name : g.nova_name;
  const say = () => (kind === 'atlas'
    ? (++seed.current % 3 === 0 ? reaction('atlas', shown, name) : encouragement({ name, weekMinutes: study.week, toNextHours: atlas.toNextHours, nextName: atlas.next?.name ?? null, lastSessionMinutes: null, seed: seed.current }))
    : (nova.latest && nova.latest.deltaAverage && nova.latest.deltaAverage > 0 ? `Your official average went up by ${nova.latest.deltaAverage.toFixed(2)}. Amazing!` : nova.latest ? reaction('nova', shown, name) : 'I’ll hatch with your first official report!'));
  const progressValue = next ? (kind === 'atlas' ? atlas.progress : Math.min(1, Math.max(0, ((nova.latest?.average ?? 0) - real.at) / (next.at - real.at)))) * 100 : 100;
  const stageText = kind === 'nova' && !nova.latest ? 'Waiting for a report' : real.name;
  if (compact) {
    // Phone: a compact row (art, name, form, progress); the rest folds away behind "Details".
    const detailsId = `cmp-details-${kind}`;
    return (
      <div className="min-w-0 rounded-xl border border-line bg-panel" data-testid={`${kind}-mini`} data-compact="true" data-minutes={kind === 'atlas' ? Math.floor(study.totalMinutes) : undefined}>
        <div className="flex items-center gap-3 p-2.5">
          <div className="relative shrink-0 h-[92px] w-[92px] rounded-lg bg-gradient-to-b from-sky-50 to-indigo-100 dark:from-slate-800 dark:to-slate-950 flex items-end justify-center overflow-hidden">
            <Awake>
              <Pettable sounds={g.sounds} message={say} testid={`pet-${kind}`}>
                <Art kind={kind} game={game} n={n} size={88} aura={kind === 'atlas' ? atlasAura : novaAura} />
              </Pettable>
            </Awake>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-bold text-[16px] text-ink truncate">{name}</span>
              <RarityPill s={real} />
            </div>
            <div className="text-[14px] font-semibold text-ink truncate" data-testid={`${kind}-stage`}>{stageText}</div>
            <div className="text-[13px] text-ink tabular truncate">{kind === 'atlas' ? <><b>{hrs(study.totalMinutes)}</b> studied</> : nova.latest ? <>Average <b>{nova.latest.average!.toFixed(2)}</b></> : 'Grows with official reports'}</div>
            <div className="mt-1.5"><Progress value={progressValue} height={6} color={next?.color ?? real.color} /></div>
          </div>
          <button className="shrink-0 h-11 w-11 -mr-1 rounded-lg text-ink flex items-center justify-center hover:bg-hover" style={{ height: 44, width: 44 }} aria-label={`Inspect ${name}`} title="Expand" onClick={() => inspect(kind)} data-testid={`inspect-${kind}`}><Maximize2 size={18} /></button>
        </div>
        <button className="w-full flex items-center justify-between px-3 text-[13px] font-semibold text-muted border-t border-line" style={{ minHeight: 44 }} aria-expanded={more} aria-controls={detailsId} onClick={() => setMore(!more)} data-testid={`${kind}-details-toggle`}>
          <span>{next ? (kind === 'atlas' ? <>{humanDuration(Math.ceil(atlas.toNextHours! * 60))} to {next.name}</> : <>Next: {next.name} at {fmtAt('nova', next.at)}</>) : 'Final form reached'}</span>
          <ChevronDown size={16} className={cx('transition-transform', more && 'rotate-180')} aria-hidden="true" />
        </button>
        {more && (
          <div id={detailsId} className="px-3 pb-3 text-[13px] text-ink space-y-1" data-testid={`${kind}-details`}>
            <div style={{ color: real.color === '#111827' ? undefined : real.color }} className="font-semibold">{real.rank} rank · form {real.n} of {list.length}</div>
            {kind === 'atlas' ? <div className="tabular">{hrs(study.week)} this week{next ? ` · ${next.name} at ${next.at} h` : ''}</div> : <div>{nova.awaiting ? 'Awaiting new semester results' : 'Counts official reports only'}</div>}
            <div className="flex gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={() => open('companions')}>Collection</Button>
              <Button size="sm" variant="secondary" icon={Maximize2} onClick={() => inspect(kind)}>Inspect</Button>
            </div>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="min-w-0 flex flex-col" data-testid={`${kind}-mini`} data-minutes={kind === 'atlas' ? Math.floor(study.totalMinutes) : undefined}>
      <div className="relative rounded-xl border border-line bg-gradient-to-b from-sky-50 to-indigo-100 dark:from-slate-800 dark:to-slate-950 flex items-end justify-center h-[248px] overflow-hidden">
        <Awake>
          <Pettable sounds={g.sounds} message={say} testid={`pet-${kind}`}>
            <Art kind={kind} game={game} n={n} size={size} aura={kind === 'atlas' ? atlasAura : novaAura} />
          </Pettable>
        </Awake>
        <button className="absolute top-2 right-2 h-8 w-8 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-line text-ink flex items-center justify-center hover:bg-white" aria-label={`Inspect ${name}`} title="Expand" onClick={() => inspect(kind)} data-testid={`inspect-${kind}`}><Maximize2 size={15} /></button>
        <div className="absolute top-2 left-2"><RankGem color={shown.color} n={shown.n} size={30} title={`Rank ${shown.n}: ${shown.rank}`} /></div>
      </div>
      <button className="mt-2 text-left group" onClick={() => open('companions')}>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-bold text-[16px] text-ink truncate group-hover:underline">{name}</span>
          <RarityPill s={real} />
        </div>
        <div className="text-[14px] font-semibold text-ink" data-testid={`${kind}-stage`}>{kind === 'nova' && !nova.latest ? 'Waiting for a report' : real.name}</div>
        <div className="text-[12.5px] font-medium" style={{ color: real.color === '#111827' ? undefined : real.color }}>{real.rank} rank · form {real.n} of {list.length}</div>
      </button>
      {kind === 'atlas' ? (
        <div className="text-[12.5px] text-ink tabular mt-1"><b>{hrs(study.totalMinutes)}</b> studied · {hrs(study.week)} this week</div>
      ) : (
        <div className="text-[12.5px] text-ink mt-1">{nova.awaiting ? 'Awaiting new semester results' : nova.latest ? <>Official average <b>{nova.latest.average!.toFixed(2)}</b></> : 'Grows with official reports'}</div>
      )}
      {next && (
        <div className="mt-1.5">
          <Progress value={(kind === 'atlas' ? atlas.progress : Math.min(1, Math.max(0, ((nova.latest?.average ?? 0) - real.at) / (next.at - real.at)))) * 100} height={8} color={next.color} />
          <div className="text-[12px] text-ink mt-1">{kind === 'atlas' ? <><b>{humanDuration(Math.ceil(atlas.toNextHours! * 60))}</b> to {next.name} ({next.at} h)</> : <>Next: <b>{next.name}</b> at an official {fmtAt('nova', next.at)}</>}</div>
        </div>
      )}
      {!next && <div className="text-[12.5px] font-semibold text-ink mt-1.5">Final form reached.</div>}
    </div>
  );
}

/** Today: the companion panel (both companions, large; tap to pet, expand to inspect). */
export function CompanionsWidget() {
  const game = useGame();
  const phone = useIsPhone();
  const { g, evals, stored, study, lastLog } = game;
  const open = useCollection();
  // A kind word after a session that just ended (shown once per session record, on this device).
  const [fresh, setFresh] = useState<number | null>(null);
  useEffect(() => {
    if (!lastLog || Date.now() - Date.parse(lastLog.ended_at) > 20 * 60000) return;
    try {
      if (localStorage.getItem('myp.lastCheered') === lastLog.id) return;
      localStorage.setItem('myp.lastCheered', lastLog.id);
    } catch {
      /* per-device nicety only */
    }
    setFresh(lastLog.focus_minutes);
  }, [lastLog?.id]);
  if (!g.enabled || !g.widget) return null;
  const unlocked = ACHIEVEMENTS.filter((a) => evals.get(a.key)?.earned && !stored.get(a.key)?.revoked_at).length;
  return (
    <section className={cx('card', phone ? 'px-3 py-3' : 'px-4 py-3.5')} data-testid="companions-widget" aria-label="Study companions">
      <div className="flex items-center gap-2 mb-2">
        <div className="flex-1 min-w-0">
          <h2 className="text-[15px] font-bold text-ink">{phone ? 'Companions' : 'Study companions'}</h2>
          {phone && <div className="text-[12.5px] font-medium text-muted tabular" data-testid="achievement-count">{unlocked} of {ACHIEVEMENTS.length} achievements</div>}
        </div>
        {!phone && <span className="text-[12.5px] font-medium text-ink tabular" data-testid="achievement-count">{unlocked}/{ACHIEVEMENTS.length} achievements</span>}
        <Button size="sm" variant="ghost" icon={Trophy} onClick={() => open('achievements')} data-testid="open-collection" style={phone ? { minHeight: 44 } : undefined}>{phone ? 'Achievements' : 'View Achievements'}</Button>
      </div>
      {fresh !== null && <div className="text-[13px] font-medium text-ink rounded-lg bg-accent-soft px-2.5 py-1.5 mb-2 flex items-center gap-2" role="status" data-testid="session-cheer"><Sparkles size={13} className="text-accent" />{encouragement({ name: g.atlas_name, weekMinutes: study.week, toNextHours: null, nextName: null, lastSessionMinutes: fresh, seed: 1 })}<button className="ml-auto text-muted" aria-label="Dismiss" onClick={() => setFresh(null)}><X size={12} /></button></div>}
      <div className={phone ? 'grid grid-cols-1 gap-2.5' : 'grid grid-cols-1 sm:grid-cols-2 gap-4'}>
        <CompanionCard kind="atlas" game={game} compact={phone} />
        <CompanionCard kind="nova" game={game} compact={phone} />
      </div>
    </section>
  );
}

/* ------------------------------------------------------- inspection view */

function upcoming(kind: Kind, from: number) {
  const list = kind === 'atlas' ? ATLAS_STAGES : NOVA_STAGES;
  return list.slice(from, from + 4).map((s) => ({ s, auras: AURAS.filter((a) => a.companion === kind && a.stage === s.n).map((a) => a.name) }));
}

/** Expanded view: the companion as large as the window allows, with its details and what comes next. */
function Inspect({ kind, onClose }: { kind: Kind; onClose: () => void }) {
  const game = useGame();
  const { g, atlas, nova, study, atlasForm, novaForm, atlasAura, novaAura, atlasBest, novaBest } = game;
  const replay = useContext(ReplayCtx);
  const list = kind === 'atlas' ? ATLAS_STAGES : NOVA_STAGES;
  const n = kind === 'atlas' ? atlasForm : novaForm;
  const st = list[n - 1];
  const best = kind === 'atlas' ? atlasBest : novaBest;
  const cur = kind === 'atlas' ? atlas.stage : list[novaBest - 1];
  const name = kind === 'atlas' ? g.atlas_name : g.nova_name;
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="overlay-root fixed inset-0 z-[60] bg-slate-950 text-white overflow-auto overscroll-contain" role="dialog" aria-modal="true" aria-label={`${name} — ${st.name}`} data-testid="inspect">
      <button type="button" className="overlay-close fixed z-[61] h-[44px] w-[44px] rounded-full bg-white text-slate-900 shadow-lg flex items-center justify-center hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300" aria-label="Close" title="Close (Esc)" onClick={onClose} data-testid="inspect-close"><X size={20} /></button>
      <div className="overlay-body min-h-full flex flex-col lg:flex-row items-center justify-center gap-6 p-6">
        <div className="rounded-3xl bg-gradient-to-b from-indigo-950 to-slate-900 border border-white/15 p-2">
          <Awake ms={45000}>
            <Art kind={kind} game={game} n={n} size={Math.min(560, Math.max(280, Math.floor(Math.min(window.innerWidth * 0.55, window.innerHeight * 0.8))))} aura={kind === 'atlas' ? atlasAura : novaAura} />
          </Awake>
        </div>
        <div className="w-full max-w-[380px] space-y-3">
          <div className="flex items-center gap-3"><RankGem color={st.color} n={st.n} size={44} /><div><div className="text-[26px] font-extrabold leading-tight">{st.name}</div><div className="text-[14px] font-semibold text-white">{name} · {st.rank} rank · form {st.n} of {list.length}</div></div></div>
          <div className="flex gap-2 items-center"><RarityPill s={st} /><span className="text-[13px] font-medium">{requirement(kind, st)}</span></div>
          {n !== cur.n && <div className="text-[13px] rounded-lg bg-white/10 px-3 py-2">Showing an earlier form you equipped. Current form: <b>{cur.name}</b>.</div>}
          <div className="grid grid-cols-2 gap-2 text-[13px]">
            {kind === 'atlas' ? (
              <>
                <Fact label="Hours studied" value={hrs(study.totalMinutes)} />
                <Fact label="This week" value={hrs(study.week)} />
                <Fact label="To next form" value={atlas.next ? humanDuration(Math.ceil(atlas.toNextHours! * 60)) : 'Final form'} />
                <Fact label="Highest form" value={list[best - 1].name} />
              </>
            ) : (
              <>
                <Fact label="Latest official average" value={nova.latest ? nova.latest.average!.toFixed(2) : '–'} />
                <Fact label="Highest form" value={list[best - 1].name} />
                <Fact label="Next form" value={NOVA_STAGES[best] ? `${NOVA_STAGES[best].name} (${fmtAt('nova', NOVA_STAGES[best].at)})` : 'Final form'} />
                <Fact label="Counts" value="Official reports only" />
              </>
            )}
          </div>
          {kind === 'atlas' && atlas.next && <div><Progress value={atlas.progress * 100} height={10} color={atlas.next.color} /><div className="text-[13px] mt-1">{hrs(study.totalMinutes)} of {atlas.next.at} h for <b>{atlas.next.name}</b></div></div>}
          <div>
            <div className="text-[12px] font-bold uppercase tracking-wider mb-1">Coming up</div>
            {upcoming(kind, cur.n).map(({ s, auras }) => <div key={s.n} className="flex items-center gap-2 py-1 text-[13px]"><RankGem color={s.color} n={s.n} size={22} locked /><b>{s.name}</b><span className="text-white/90">· {requirement(kind, s)}</span>{auras.length > 0 && <span className="text-amber-200">· aura: {auras.join(', ')}</span>}</div>)}
            {!upcoming(kind, cur.n).length && <div className="text-[13px]">Every form reached. Legendary.</div>}
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            {n > 1 && <Button variant="secondary" icon={RotateCcw} onClick={() => { onClose(); replay(kind, n); }}>Replay this evolution</Button>}
            <Button variant="secondary" icon={X} onClick={onClose} data-testid="inspect-done">Close</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
function Fact({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg bg-white/10 px-2.5 py-1.5"><div className="text-[11.5px] font-medium text-white/90">{label}</div><div className="font-bold tabular">{value}</div></div>;
}

/* ------------------------------------------------------- collection */

function Collection({ initial, onClose }: { initial: CollectionTab; onClose: () => void }) {
  const [tab, setTab] = useState(initial);
  const game = useGame();
  return (
    <Modal open onClose={onClose} title="My Collection" width={980} description="Companions and achievements grow from your own records. Everything is free: nothing here can be bought, and nothing is ever taken away for a missed day.">
      <div data-testid="collection">
        <div className="mb-3"><Segmented value={tab} onChange={setTab} options={[{ value: 'companions', label: 'Companions' }, { value: 'achievements', label: 'Achievements' }]} /></div>
        {tab === 'companions' ? <Companions game={game} /> : <Gallery evals={game.evals} stored={game.stored} years={game.years} periods={game.periods} />}
      </div>
    </Modal>
  );
}

function Stat({ label, value, testid }: { label: string; value: string; testid?: string }) {
  return <div className="rounded-lg border border-line px-2.5 py-1.5"><div className="text-[11.5px] font-medium text-muted">{label}</div><div className="font-bold text-ink tabular text-[14px]" data-testid={testid}>{value}</div></div>;
}

function NameField({ value, label, onSave }: { value: string; label: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <Input className="!h-8 !w-44 font-bold" value={v} maxLength={30} aria-label={label} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() && v.trim() !== value && onSave(v.trim())} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />;
}

function Companions({ game }: { game: Game }) {
  const [which, setWhich] = useState<Kind>('atlas');
  return (
    <div>
      <div className="mb-3"><Segmented size="sm" value={which} onChange={setWhich} options={[{ value: 'atlas', label: `${game.g.atlas_name} · study hours` }, { value: 'nova', label: `${game.g.nova_name} · official results` }]} /></div>
      <CompanionSection kind={which} game={game} key={which} />
    </div>
  );
}

function CompanionSection({ kind, game }: { kind: Kind; game: Game }) {
  const { g, atlas, nova, study, atlasBest, novaBest, atlasForm, novaForm, accessories, auras, atlasDates, novaDates: nDates } = game;
  const replay = useContext(ReplayCtx);
  const inspect = useContext(InspectCtx);
  const list = kind === 'atlas' ? ATLAS_STAGES : NOVA_STAGES;
  const best = kind === 'atlas' ? atlasBest : novaBest;
  const form = kind === 'atlas' ? atlasForm : novaForm;
  const cur = kind === 'atlas' ? atlas.stage : list[novaBest - 1];
  const name = kind === 'atlas' ? g.atlas_name : g.nova_name;
  const save = (p: Partial<typeof g>) => saveSettings({ gamification: p });
  const dateOf = (n: number) => (kind === 'atlas' ? atlasDates.get(n) : nDates.get(n)) ?? null;
  return (
    <section data-testid={`${kind}-panel`}>
      <div className="flex flex-col sm:flex-row gap-4 items-start">
        <div className="rounded-xl border border-line bg-gradient-to-b from-sky-50 to-indigo-100 dark:from-slate-800 dark:to-slate-950 shrink-0">
          <Awake><Pettable sounds={g.sounds} message={() => reaction(kind, list[form - 1], name)}><Art kind={kind} game={game} n={form} size={220} aura={kind === 'atlas' ? game.atlasAura : game.novaAura} /></Pettable></Awake>
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap"><NameField value={name} label={kind === 'atlas' ? 'Atlas name' : 'Nova name'} onSave={(v) => save(kind === 'atlas' ? { atlas_name: v } : { nova_name: v })} /><Button size="sm" variant="ghost" icon={Maximize2} onClick={() => inspect(kind)}>Expand</Button></div>
          <div className="flex items-center gap-2 flex-wrap"><RankGem color={cur.color} n={cur.n} size={26} /><span className="text-[16px] font-bold text-ink">{kind === 'nova' && !nova.latest ? 'Waiting for a report' : cur.name}</span><RarityPill s={cur} /><span className="text-[13px] font-medium text-ink">{cur.rank} rank · form {cur.n} of {list.length}</span></div>
          <div className="text-[12.5px] text-ink">{kind === 'atlas' ? 'Grows with completed study time. Breaks, cancelled sessions and overlapping records are not counted.' : 'Reflects the average grade (out of 7) of your official semester or annual reports — academic grades only, never effort grades, interim reports or estimates. Forms you reach are kept even if a later average is lower.'}</div>
          {kind === 'atlas' ? (
            atlas.next ? <div><Progress value={atlas.progress * 100} height={8} color={atlas.next.color} /><div className="text-[12.5px] text-ink mt-1"><b>{humanDuration(Math.ceil(atlas.toNextHours! * 60))}</b> more to <b>{atlas.next.name}</b> ({atlas.next.at} h)</div></div> : <div className="text-[13px] font-semibold">Final form reached.</div>
          ) : (
            nova.awaiting && <div className="rounded-lg bg-hover px-3 py-2 text-[12.5px] text-ink" data-testid="nova-awaiting"><Sparkles size={13} className="inline text-accent" /> Awaiting new semester results — {name} keeps its {cur.name} form until the next official report.</div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
            {kind === 'atlas' ? (
              <>
                <Stat label="This week" value={hrs(study.week)} testid="atlas-week" />
                <Stat label="This month" value={hrs(study.month)} />
                <Stat label="This semester" value={study.semester === null ? '–' : hrs(study.semester)} />
                <Stat label="Lifetime" value={hrs(study.totalMinutes)} testid="atlas-total" />
              </>
            ) : (
              <>
                <Stat label="Latest official average" value={nova.latest ? nova.latest.average!.toFixed(2) : '–'} testid="nova-average" />
                <Stat label="Current form" value={nova.current?.name ?? '–'} />
                <Stat label="Highest form" value={list[best - 1].name} />
                <Stat label="Next form" value={NOVA_STAGES[best] ? `${NOVA_STAGES[best].name} (${fmtAt('nova', NOVA_STAGES[best].at)})` : 'Final form'} />
              </>
            )}
          </div>
          {kind === 'atlas' && study.manualMinutes > 0 && <div className="text-[12px] text-muted flex items-center gap-1"><Info size={12} /> {hrs(study.manualMinutes)} of this is self-reported (manual logs or sessions marked done without a timer).</div>}
          {kind === 'nova' && nova.latest && <div className="text-[12px] text-muted">From {nova.latest.label}.</div>}
          {kind === 'nova' && nova.preview && <div className="text-[12.5px] text-ink flex items-center gap-2" data-testid="nova-preview"><NovaArt stage={nova.preview.n} size={34} silhouette /> Preview from your current estimate ({nova.previewAverage!.toFixed(2)}): {nova.preview.name}. Not permanent — only an official report changes {name}.</div>}
        </div>
      </div>

      <h3 className="text-[14px] font-bold text-ink mt-4 mb-1.5">Forms <span className="font-medium text-muted">· {best} of {list.length} reached · equip any form you have reached</span></h3>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2" role="radiogroup" aria-label={`${name} form`} data-testid={`${kind}-forms`}>
        {list.map((s) => {
          const ok = s.n <= best;
          const on = form === s.n;
          const date = ok ? dateOf(s.n) : null;
          return (
            <div key={s.n} className={cx('rounded-xl border p-2 flex flex-col', on ? 'border-accent ring-2 ring-accent' : 'border-line')} style={{ borderTopWidth: 4, borderTopColor: RARITY_COLOR[s.rarity] }} data-testid="form-card" data-unlocked={ok ? 'true' : 'false'}>
              <div className="flex items-center gap-1.5"><RankGem color={s.color} n={s.n} size={22} locked={!ok} /><span className="font-bold text-[13px] text-ink truncate">{s.name}</span></div>
              <div className="flex justify-center py-1"><Art kind={kind} game={game} n={s.n} size={96} still silhouette={!ok} title={ok ? s.name : `${s.name} (locked)`} /></div>
              <div className="text-[11.5px] font-semibold" style={{ color: RARITY_COLOR[s.rarity] }}>{s.rarity} · {s.rank}</div>
              <div className="text-[11.5px] text-ink">{requirement(kind, s)}</div>
              <div className="text-[11.5px] text-muted min-h-[16px]">{ok ? (date ? `Unlocked ${date}` : 'Unlocked') : <span className="inline-flex items-center gap-1"><Lock size={10} /> Locked</span>}</div>
              {ok && (
                <div className="flex gap-1 mt-1">
                  <button role="radio" aria-checked={on} onClick={() => save(kind === 'atlas' ? { atlas_form: s.n === cur.n ? null : s.n } : { nova_form: s.n === novaBest ? null : s.n })} className={cx('chip border flex-1 justify-center', on ? 'border-accent text-accent font-semibold' : 'border-line')}>{on ? <><Check size={11} /> Equipped</> : 'Equip'}</button>
                  {s.n > 1 && <button className="chip border border-line" title="Replay evolution" aria-label={`Replay ${s.name} evolution`} onClick={() => replay(kind, s.n)} data-testid={s.n === form ? `replay-${kind}` : undefined}><RotateCcw size={11} /></button>}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <h3 className="text-[14px] font-bold text-ink mt-4 mb-1.5">Auras <span className="font-medium text-muted">· unlocked by reaching forms</span></h3>
      <div className="flex flex-wrap gap-1.5 text-[12px]" data-testid={`${kind}-auras`}>
        <button onClick={() => save(kind === 'atlas' ? { atlas_aura: null } : { nova_aura: null })} aria-pressed={!(kind === 'atlas' ? g.atlas_aura : g.nova_aura)} className={cx('chip border', !(kind === 'atlas' ? g.atlas_aura : g.nova_aura) ? 'border-accent text-accent font-semibold' : 'border-line text-ink')}>Form default</button>
        {AURAS.map((a) => {
          const ok = auras.has(a.id);
          const on = (kind === 'atlas' ? g.atlas_aura : g.nova_aura) === a.id;
          return <button key={a.id} disabled={!ok} onClick={() => save(kind === 'atlas' ? { atlas_aura: a.id } : { nova_aura: a.id })} aria-pressed={on} title={ok ? a.name : `Unlock: ${a.hint}`} className={cx('chip border', on ? 'border-accent text-accent font-semibold' : 'border-line text-ink', !ok && 'opacity-60')}>{!ok && <Lock size={10} className="inline mr-0.5" />}{a.name}{!ok && <span className="text-muted"> · {a.hint}</span>}</button>;
        })}
      </div>
      <Palettes list={kind === 'atlas' ? ATLAS_PALETTES : NOVA_PALETTES} reached={best} value={kind === 'atlas' ? g.atlas_palette : g.nova_palette} onChange={(v) => save(kind === 'atlas' ? { atlas_palette: v as any } : { nova_palette: v as any })} />
      <Accessories unlocked={accessories} value={kind === 'atlas' ? g.atlas_accessory : g.nova_accessory} onChange={(v) => save(kind === 'atlas' ? { atlas_accessory: v } : { nova_accessory: v })} testid={`${kind}-accessories`} />
    </section>
  );
}

function Accessories({ unlocked, value, onChange, testid }: { unlocked: Set<AccessoryId>; value: string | null; onChange: (v: string | null) => void; testid: string }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[12px]" data-testid={testid}>
      <span className="font-bold text-ink text-[13px] mr-1">Accessories <span className="font-medium text-muted">· from achievements</span></span>
      <button onClick={() => onChange(null)} aria-pressed={!value} className={cx('chip border', !value ? 'border-accent text-accent font-semibold' : 'border-line text-ink')}>None</button>
      {ACCESSORIES.map((a) => {
        const ok = unlocked.has(a.id);
        return <button key={a.id} disabled={!ok} title={ok ? a.name : `Unlock with: ${a.hint}`} onClick={() => onChange(a.id)} aria-pressed={value === a.id} className={cx('chip border', value === a.id ? 'border-accent text-accent font-semibold' : 'border-line text-ink', !ok && 'opacity-60')}>{!ok && <Lock size={10} className="inline mr-0.5" />}{a.name}{!ok && ` · ${a.hint}`}</button>;
      })}
    </div>
  );
}

function Palettes({ list, reached, value, onChange }: { list: readonly { id: string; name: string; stage: number }[]; reached: number; value: string; onChange: (v: string) => void }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[12px]">
      <span className="font-bold text-ink text-[13px] mr-1">Colours <span className="font-medium text-muted">· free, unlocked by growing</span></span>
      {list.map((p) => {
        const ok = reached >= p.stage || value === p.id; // a colour chosen in an earlier version is never taken away
        return <button key={p.id} disabled={!ok} onClick={() => onChange(p.id)} aria-pressed={value === p.id} className={cx('chip border', value === p.id ? 'border-accent text-accent font-semibold' : 'border-line text-ink', !ok && 'opacity-60')}>{!ok && <Lock size={10} className="inline mr-0.5" />}{p.name}{!ok && ` · form ${p.stage}`}</button>;
      })}
    </div>
  );
}

/* --------------------------------------------------------------- gallery */

function Gallery({ evals, stored, years, periods }: { evals: Map<string, Evaluation>; stored: Map<string, Stored>; years: { id: string; name: string; grade_level: string }[]; periods: { id: string; name: string }[] }) {
  const [cat, setCat] = useState<'all' | (typeof CATEGORIES)[number]>('all');
  const [status, setStatus] = useState<'all' | 'unlocked' | 'locked'>('all');
  const isUnlocked = (a: AchievementDef) => !!stored.get(a.key) && !stored.get(a.key)!.revoked_at;
  const list = ACHIEVEMENTS.filter((a) => (cat === 'all' || a.category === cat) && (status === 'all' || (status === 'unlocked') === isUnlocked(a)));
  return (
    <div data-testid="gallery">
      <div className="flex flex-wrap gap-2 mb-3">
        <Segmented size="sm" value={cat} onChange={setCat} options={[{ value: 'all', label: 'All' }, ...CATEGORIES.map((c) => ({ value: c, label: CATEGORY_NAME[c] }))]} />
        <Segmented size="sm" value={status} onChange={setStatus} options={[{ value: 'all', label: 'All' }, { value: 'unlocked', label: 'Unlocked' }, { value: 'locked', label: 'Locked' }]} />
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {list.map((a) => {
          const row = stored.get(a.key);
          const unlocked = isUnlocked(a);
          const pr = evals.get(a.key)?.progress;
          const year = row?.year_id ? years.find((y) => y.id === row.year_id) : null;
          const sem = row?.period_id ? periods.find((p) => p.id === row.period_id) : null;
          return (
            <div key={a.key} className={cx('rounded-xl border border-line p-3 flex gap-3', !unlocked && 'bg-hover/40')} data-testid="achievement" data-key={a.key} data-unlocked={unlocked ? 'true' : 'false'}>
              <Medal rank={a.rank} locked={!unlocked} size={40} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap"><span className="font-semibold text-[13.5px]">{a.name}</span><Badge tone="muted">{RANK_LABEL[a.rank]}</Badge>{row?.historical && unlocked && <Badge tone="muted">Historical</Badge>}</div>
                <div className="text-[12px] text-muted mt-0.5">{a.description}</div>
                <div className="text-[11.5px] text-subtle mt-1">Requirement: {a.requirement}</div>
                {unlocked ? (
                  <div className="text-[11.5px] mt-1 text-ok">Unlocked {row!.earned_on}{year ? ` · ${year.grade_level || year.name}` : ''}{sem ? ` · ${sem.name}` : ''}</div>
                ) : (
                  <>
                    {row?.revoked_at && <div className="text-[11.5px] mt-1 text-warn">Withdrawn after a correction to your records (first unlocked {row.earned_on}).</div>}
                    {pr && pr.target > 0 && <div className="mt-1.5"><Progress value={(Math.min(pr.current, pr.target) / pr.target) * 100} height={4} /><div className="text-[11px] text-subtle mt-0.5 tabular">{fmtProgress(pr.current)} / {fmtProgress(pr.target)} {pr.unit}</div></div>}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {!list.length && <div className="text-[13px] text-muted py-6 text-center">Nothing here with these filters.</div>}
    </div>
  );
}
const fmtProgress = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(v < 10 ? 2 : 1));

/* ----------------------------------------------------------- celebrations */

/**
 * Small, grouped, never blocking: one card in the corner. A higher tier implies the lower ones and is celebrated once.
 * Unlocks dated in the past (historical imports) are summarised as one line instead of one celebration each.
 */
function Celebrations({ onOpen }: { onOpen: () => void }) {
  const g = useSettings().gamification;
  // An evolution is waiting or playing: the card waits until it has finished (and its timer does not run).
  const evolving = useContext(EvoBusyCtx);
  const evolvingRef = useRef(evolving);
  evolvingRef.current = evolving;
  const stored = useAllTable('achievements');
  const [shown, setShown] = useState<Stored[] | null>(null);
  const busy = useRef(false);
  // Ids already shown in this session: never shown twice while the "seen" write is on its way.
  const done = useRef(new Set<string>());
  const unseen = stored.filter((r) => !r.seen && !r.revoked_at && !done.current.has(r.id));
  const markSeen = async (rows: Stored[]) => { for (const r of rows) await db.update('achievements', r.id, { seen: true }).catch(() => {}); };
  useEffect(() => {
    if (!unseen.length || shown || busy.current || (evolving && g.enabled && g.notifications)) return;
    // Disabled: keep progress, never pop up later in a burst.
    if (!g.enabled || !g.notifications) { busy.current = true; for (const r of unseen) done.current.add(r.id); void markSeen(unseen).finally(() => (busy.current = false)); return; }
    setShown(unseen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unseen.length, g.enabled, g.notifications, shown, evolving]);
  useEffect(() => {
    if (!shown) return;
    // The 9-second timer only runs while the card can actually be seen (not behind an evolution sequence).
    let left = 9000;
    const t = setInterval(() => {
      if (!evolvingRef.current && !document.querySelector('[data-testid="evolution"]')) left -= 500;
      if (left <= 0) dismiss();
    }, 500);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  const dismiss = () => { if (shown) { for (const r of shown) done.current.add(r.id); void markSeen(shown); } setShown(null); };
  // Something withdrawn since the card appeared (e.g. an undone semester start) is not celebrated.
  const live = (shown ?? []).filter((r) => stored.some((x) => x.id === r.id && !x.revoked_at));
  useEffect(() => { if (shown && !live.length) setShown(null); }, [shown, live.length]);
  if (!shown || !live.length || evolving) return null;
  const historical = live.filter((r) => r.historical);
  const fresh = celebrationGroup(live.filter((r) => !r.historical));
  return (
    <div className={cx('fixed z-50 bottom-4 left-4 w-[320px] card shadow-pop p-3', g.animations && 'celebrate-in')} role="status" aria-live="polite" data-testid="celebration">
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          {fresh.slice(0, 3).map((r) => { const a = ACHIEVEMENT_BY_KEY.get(r.key); return a ? <div key={r.id} className="flex items-center gap-2 py-0.5"><Medal rank={a.rank} size={26} /><div className="min-w-0"><div className="text-[13px] font-semibold truncate">{a.name}</div><div className="text-[11px] text-muted">{RANK_LABEL[a.rank]} · unlocked</div></div></div> : null; })}
          {fresh.length > 3 && <div className="text-[12px] text-muted">and {fresh.length - 3} more</div>}
          {historical.length > 0 && <div className="text-[12.5px] mt-0.5" data-testid="historical-summary"><b>{historical.length}</b> achievement{historical.length === 1 ? '' : 's'} from your academic history, dated when they were earned.</div>}
        </div>
        <button className="text-subtle hover:text-ink" aria-label="Dismiss" onClick={dismiss}><X size={14} /></button>
      </div>
      <div className="flex justify-end mt-1"><Button size="sm" variant="ghost" onClick={() => { dismiss(); onOpen(); }}>View</Button></div>
    </div>
  );
}

/* --------------------------------------------------------------- settings */

export function GamificationSettings() {
  const g = useSettings().gamification;
  const save = (p: Partial<typeof g>) => saveSettings({ gamification: p });
  return (
    <Card title="Companions & achievements">
      <div className="divide-y divide-line" data-testid="gamification-settings">
        <Switch label="Companions and achievements" checked={g.enabled} onChange={(v) => save({ enabled: v })} description="Off hides them everywhere. Your progress keeps being recorded and is all there if you turn them back on." />
        <Switch label="Show on Today" checked={g.widget} disabled={!g.enabled} onChange={(v) => save({ widget: v })} />
        <Switch label="Celebrate new achievements" checked={g.notifications} disabled={!g.enabled} onChange={(v) => save({ notifications: v })} description="A small card in the corner that never interrupts. Several at once are grouped." />
        <Switch label="Animations" checked={g.animations} disabled={!g.enabled} onChange={(v) => save({ animations: v })} description="Idle motion and evolution sequences. Also off when Reduce motion is on; evolutions can always be skipped." />
        <Switch label="Sounds" checked={g.sounds} disabled={!g.enabled} onChange={(v) => save({ sounds: v })} description="Soft chimes when you pet a companion or it evolves. Off by default." />
      </div>
    </Card>
  );
}
