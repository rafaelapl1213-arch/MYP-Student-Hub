import { useEffect, useMemo, useState } from 'react';
import { Users, Trophy, Crown, Search, ShieldCheck, RefreshCw, EyeOff, Info, Sparkles } from 'lucide-react';
import { Button, Card, Field, Input, PageHeader, Switch, Badge, Empty, cx } from '../components/ui';
import { AtlasArt, NovaArt } from '../components/CompanionArt';
import { useGame } from '../components/Achievements';
import { api } from '../lib/api';
import { useNav } from '../lib/nav';
import { useSettings } from '../lib/store';
import { ATLAS_STAGES, NOVA_STAGES, RARITY_COLOR } from '../../shared/companions';
import { BOARDS, USERNAME_RE, publishedLooks, type Board, type BoardRow, type Directory, type Leaderboard, type Member } from '../../shared/community';

/* Small in-memory cache: the community is fetched when this page opens (or on Refresh), never polled. */
const TTL = 5 * 60000;
const cache = new Map<string, { at: number; data: any }>();
async function cached<T>(key: string, load: () => Promise<T>, force = false): Promise<T> {
  const hit = cache.get(key);
  if (!force && hit && Date.now() - hit.at < TTL) return hit.data;
  const data = await load();
  cache.set(key, { at: Date.now(), data });
  return data;
}
export const clearCommunityCache = () => cache.clear();

/** Rank effects for the high forms (Atlas form numbers): calm rotating rings, no blur or fog; off with reduced motion. */
export function rankFx(atlasForm: number | null | undefined) {
  const f = atlasForm ?? 0;
  if (f >= 26) return 'rfx rfx-absolute';
  if (f >= 21) return 'rfx rfx-universal';
  if (f >= 17) return 'rfx rfx-galactic';
  if (f >= 14) return 'rfx rfx-celestial';
  if (f >= 12) return 'rfx rfx-mythic';
  if (f >= 10) return 'rfx rfx-diamond';
  return '';
}
const formName = (kind: 'atlas' | 'nova', n: number | null) => (n ? (kind === 'atlas' ? ATLAS_STAGES : NOVA_STAGES)[n - 1] : null);

function Avatar({ m, kind = 'atlas', size = 52 }: { m: Member; kind?: 'atlas' | 'nova'; size?: number }) {
  const form = kind === 'nova' ? m.nova_form : m.atlas_form;
  const st = formName(kind, form);
  return (
    <div className={cx('relative shrink-0 rounded-full flex items-center justify-center', rankFx(kind === 'atlas' ? m.atlas_form : null))} style={{ width: size, height: size }} title={st ? `${st.name} · ${st.rarity}` : 'Companion hidden'}>
      <div className="rounded-full bg-hover flex items-center justify-center overflow-hidden" style={{ width: size - 4, height: size - 4 }}>
        {form ? (kind === 'nova' ? <NovaArt stage={form} size={size - 8} aura={m.nova_aura} still /> : <AtlasArt stage={form} size={size - 8} aura={m.atlas_aura} still />) : <EyeOff size={size / 3} className="text-subtle" />}
      </div>
    </div>
  );
}

function valueText(b: Board, v: number) {
  if (b === 'atlas') return formName('atlas', v)?.name ?? `Form ${v}`;
  if (b === 'nova') return formName('nova', v)?.name ?? `Form ${v}`;
  if (b === 'achievements') return `${v} unlocked`;
  if (b === 'ascension') return `${v} pts`;
  return `${v.toLocaleString(undefined, { maximumFractionDigits: 1 })} h`;
}

function Podium({ rows, board }: { rows: BoardRow[]; board: Board }) {
  const first = rows[0], second = rows[1], third = rows[2];
  if (!first) return null;
  const kind = board === 'nova' ? 'nova' : 'atlas';
  const slot = (r: BoardRow | undefined, place: 1 | 2 | 3) => {
    if (!r) return <div className={cx('flex-1', place === 1 ? 'order-2' : place === 2 ? 'order-1' : 'order-3')} aria-hidden />;
    const tone = place === 1 ? 'podium-gold' : place === 2 ? 'podium-silver' : 'podium-bronze';
    const st = formName(kind, kind === 'nova' ? r.nova_form : r.atlas_form);
    return (
      <div className={cx('flex-1 min-w-0 flex flex-col items-center text-center', place === 1 ? 'order-2' : place === 2 ? 'order-1 pt-6' : 'order-3 pt-10')} data-testid={`podium-${place}`}>
        <div className="h-6 flex items-end">{place === 1 && <Crown size={22} className="text-[#d4a017]" aria-label="First place" />}</div>
        <Avatar m={r} kind={kind} size={place === 1 ? 84 : 68} />
        <div className={cx('mt-2 text-[13px] font-semibold truncate max-w-full', r.me ? 'text-[#c4b5fd]' : 'text-white')}>{r.username}{r.me && ' (you)'}</div>
        {st && <div className="text-[11px] truncate max-w-full text-white/75"><span className="inline-block h-2 w-2 rounded-full mr-1 align-middle" style={{ background: RARITY_COLOR[st.rarity] === '#111827' ? '#e5e7eb' : RARITY_COLOR[st.rarity] }} />{st.name} · {st.rarity}</div>}
        <div className={cx('mt-2 w-full rounded-t-xl flex flex-col items-center justify-start pt-2 font-semibold', tone, place === 1 ? 'h-24' : place === 2 ? 'h-16' : 'h-12')}>
          <span className="text-[18px] leading-none">{place}</span>
          <span className="text-[11.5px] mt-1 tabular">{valueText(board, r.value)}</span>
        </div>
      </div>
    );
  };
  return <div className="podium-stage flex items-start gap-2 sm:gap-4 px-3 pt-3 rounded-2xl" role="list" aria-label="Top three">{slot(second, 2)}{slot(first, 1)}{slot(third, 3)}</div>;
}

export function Community() {
  const settings = useSettings();
  const { navigate } = useNav();
  const game = useGame();
  const [tab, setTab] = useState<'boards' | 'members' | 'privacy'>('boards');
  const [board, setBoard] = useState<Board>('week');
  const [lb, setLb] = useState<Leaderboard | null>(null);
  const [dir, setDir] = useState<Directory | null>(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<any>(null);
  const [name, setName] = useState('');
  const [nameMsg, setNameMsg] = useState('');

  useEffect(() => {
    void api.cloud.status().then(setStatus).catch(() => setStatus(null));
  }, []);
  const signedIn = !!status?.user?.confirmed;
  const linked = !!status?.linkedUserId && status?.linkedUserId === status?.user?.id;

  const load = async (force = false) => {
    if (!signedIn) return;
    setBusy(true);
    setErr('');
    try {
      const l = await cached<Leaderboard>('lb:' + board, () => api.cloud.cmd('leaderboard', { board }), force);
      setLb(l);
      if (l.mine && !name) setName(l.mine.username);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  // Publish this device's companion looks once per change (the server validates and clamps every value).
  const looks = useMemo(() => publishedLooks({ atlasForm: game.atlasForm, atlasAura: game.atlasAura, novaBest: game.novaBest, novaForm: game.novaForm, novaAura: game.novaAura }, !!lb?.mine?.share_nova, settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone), [game.atlasForm, game.atlasAura, game.novaBest, game.novaForm, game.novaAura, lb?.mine?.share_nova, settings.timezone]);
  useEffect(() => {
    if (!signedIn || !lb?.mine) return;
    const key = 'myp-community-looks:' + status.user.id;
    const sig = JSON.stringify(looks);
    let last = '';
    try { last = localStorage.getItem(key) ?? ''; } catch { /* storage blocked: publish anyway */ }
    if (last === sig) return;
    void api.cloud.cmd('communityProfile', { patch: looks }).then(() => { try { localStorage.setItem(key, sig); } catch { /* ignore */ } }).catch(() => {});
  }, [signedIn, lb?.mine, looks, status?.user?.id]);
  useEffect(() => { void load(); }, [signedIn, board]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!signedIn || tab !== 'members') return;
    const t = setTimeout(() => void cached<Directory>('dir:' + q.trim().toLowerCase(), () => api.cloud.cmd('community', { search: q.trim() })).then(setDir).catch((e) => setErr(e.message)), q ? 350 : 0);
    return () => clearTimeout(t);
  }, [signedIn, tab, q]);

  const saveProfile = async (patch: any, ok: string) => {
    setNameMsg('');
    try {
      await api.cloud.cmd('communityProfile', { patch });
      clearCommunityCache();
      await load(true);
      setNameMsg(ok);
    } catch (e: any) {
      setNameMsg(e.message);
    }
  };

  const meta = BOARDS.find((b) => b.id === board)!;
  const mine = lb?.mine;
  const atlasNext = game.atlas.next;

  return (
    <div className={cx('max-w-[980px] mx-auto pb-24', !settings.gamification.animations && 'no-anim')} data-page="community">
      <PageHeader title="Community" icon={Trophy} color="#c8930a" subtitle="Every Student Hub member, and friendly leaderboards. Your email, grades, GPA, reports and records are never shown." actions={signedIn && <Button size="sm" icon={RefreshCw} disabled={busy} onClick={() => void load(true)}>Refresh</Button>} />
      {!status ? null : !signedIn ? (
        <Empty icon={Users} title="Sign in to join the Community" action={<Button variant="primary" onClick={() => navigate('account')}>Account &amp; Sync</Button>}>
          The Community lists every confirmed Student Hub account with a username and companion. Sign in (and turn on sync) to see it.
        </Empty>
      ) : (
        <>
          {!linked && <div className="mb-3 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2 text-[12.5px] text-warn">Study hours are counted from synced records. Turn on sync in Account &amp; Sync so your study time appears here.</div>}
          <div className="flex gap-1 p-1 rounded-xl bg-hover mb-4" role="tablist">
            {([['boards', 'Leaderboards', Trophy], ['members', 'Members', Users], ['privacy', 'Privacy', ShieldCheck]] as const).map(([id, label, Icon]) => (
              <button key={id} role="tab" aria-selected={tab === id} data-testid={`community-tab-${id}`} onClick={() => setTab(id)} className={cx('flex-1 min-h-[44px] rounded-lg text-[13px] font-medium flex items-center justify-center gap-1.5', tab === id ? 'bg-panel shadow-sm text-fg' : 'text-muted')}>
                <Icon size={15} /> {label}
              </button>
            ))}
          </div>
          {err && <div role="alert" className="mb-3 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-[13px] text-danger">{err}</div>}

          {tab === 'boards' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5" role="radiogroup" aria-label="Leaderboard">
                {BOARDS.map((b) => (
                  <button key={b.id} role="radio" aria-checked={board === b.id} data-testid={`board-${b.id}`} onClick={() => setBoard(b.id)} className={cx('min-h-[40px] rounded-lg px-2 text-[12.5px] font-medium border', board === b.id ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted hover:bg-hover')}>
                    {b.short}
                  </button>
                ))}
              </div>
              <Card padded>
                <div className="flex items-baseline justify-between gap-2 mb-3">
                  <h2 className="text-[16px] font-semibold">{meta.label}</h2>
                  <span className="text-[12px] text-subtle">{lb ? `${lb.ranked ?? lb.rows.length} ranked` : ''}</span>
                </div>
                <p className="text-[12px] text-muted mb-4">{meta.hint}</p>
                {!lb ? <div className="h-40" /> : lb.rows.length === 0 ? (
                  <div className="text-[13px] text-subtle py-8 text-center">{board === 'nova' ? 'Nobody shares Nova yet. Sharing is optional (Privacy tab).' : 'No shared statistics yet this period. Enable sharing in the Privacy tab to participate.'}</div>
                ) : (
                  <>
                    <Podium rows={lb.rows} board={board} />
                    <ol className="mt-4 divide-y divide-line/70" data-testid="board-rows">
                      {lb.rows.slice(3).map((r) => (
                        <li key={r.username} className={cx('flex items-center gap-3 py-2 px-2 rounded-lg', r.me && 'bg-accent/10 ring-1 ring-accent/50')} data-me={r.me || undefined}>
                          <span className="w-8 text-right tabular text-[13px] font-semibold text-muted">{r.rank}</span>
                          <Avatar m={r} kind={board === 'nova' ? 'nova' : 'atlas'} size={40} />
                          <span className="flex-1 min-w-0 truncate text-[13.5px]">{r.username}{r.me && <Badge tone="accent" className="ml-1.5">you</Badge>}</span>
                          <span className="tabular text-[13px] font-medium">{valueText(board, r.value)}</span>
                        </li>
                      ))}
                    </ol>
                  </>
                )}
                {lb?.me && !lb.rows.some((r) => r.me) && (
                  <div className="mt-3 flex items-center gap-3 rounded-lg bg-accent/10 ring-1 ring-accent/50 px-3 py-2 text-[13px]" data-testid="my-rank"><span className="font-semibold tabular">#{lb.me.rank}</span><span className="flex-1">You</span><span className="tabular">{valueText(board, lb.me.value)}</span></div>
                )}
                {mine && !mine.share_study && board !== 'nova' && <div className="mt-3 text-[12.5px] text-muted flex gap-1.5"><EyeOff size={14} className="shrink-0 mt-0.5" />Your statistics are hidden from others, so you are not ranked here. You still see your own numbers below.</div>}
              </Card>
              {mine && (
                <Card title="Your progress" icon={Sparkles}>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
                    <div><div className="text-subtle text-[11.5px]">This week</div><div className="text-[18px] font-semibold tabular">{mine.week_hours} h</div></div>
                    <div><div className="text-subtle text-[11.5px]">This month</div><div className="text-[18px] font-semibold tabular">{mine.month_hours} h</div></div>
                    <div><div className="text-subtle text-[11.5px]">Achievements</div><div className="text-[18px] font-semibold tabular">{mine.achievements}</div></div>
                    <div><div className="text-subtle text-[11.5px]">Atlas</div><div className="text-[14px] font-semibold">{formName('atlas', mine.atlas_stage)?.name}</div></div>
                  </div>
                  {atlasNext && <div className="mt-3 text-[12.5px] text-muted">Next milestone: <b className="text-fg">{atlasNext.name}</b> ({atlasNext.rarity}) in {Math.max(0, game.atlas.toNextHours ?? 0).toFixed(1)} h of study.</div>}
                  <p className="mt-3 text-[11.5px] text-subtle flex gap-1.5"><Info size={13} className="shrink-0 mt-0.5" />Rest matters more than rank: leaderboards count at most 10 hours a day, and breaks never count against you.</p>
                </Card>
              )}
            </div>
          )}

          {tab === 'members' && (
            <Card padded>
              <div className="flex items-center gap-2 mb-3">
                <div className="relative flex-1">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search usernames" aria-label="Search usernames" className="pl-9 min-h-[44px]" data-testid="member-search" />
                </div>
                <span className="shrink-0" data-testid="member-total"><Badge tone="default">{dir ? `${dir.total} member${dir.total === 1 ? '' : 's'}` : '…'}</Badge></span>
              </div>
              {dir && dir.members.length === 0 && <div className="text-[13px] text-subtle py-6 text-center">No member matches “{q}”.</div>}
              <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2" data-testid="member-list">
                {dir?.members.map((m) => {
                  const st = formName('atlas', m.atlas_form);
                  return (
                    <li key={m.username} className={cx('flex items-center gap-3 rounded-xl border px-3 py-2.5', m.me ? 'border-accent bg-accent/10' : 'border-line')} data-me={m.me || undefined}>
                      <Avatar m={m} size={48} />
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-medium truncate">{m.username}{m.me && <Badge tone="accent" className="ml-1.5">you</Badge>}</div>
                        <div className="text-[11.5px] truncate" style={st ? { color: RARITY_COLOR[st.rarity] } : undefined}>{m.stats_hidden && !m.me ? 'Statistics hidden' : st ? `${st.name} · ${st.rarity}` : ''}</div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          {tab === 'privacy' && mine && (
            <div className="space-y-4">
              <Card title="Your username" icon={Users}>
                <form className="flex flex-col sm:flex-row gap-2" onSubmit={(e) => { e.preventDefault(); if (!USERNAME_RE.test(name.trim())) return setNameMsg('Usernames are 3–20 letters, digits, dots, dashes or underscores, starting with a letter or digit.'); void saveProfile({ username: name.trim() }, 'Username saved.'); }}>
                  <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} autoComplete="off" spellCheck={false} aria-label="Username" className="min-h-[44px] flex-1" data-testid="username" />
                  <Button type="submit" variant="primary" className="min-h-[44px]">Save</Button>
                </form>
                <p className="text-[12px] text-muted mt-2">{mine.username_chosen ? 'Visible to other members.' : 'This name was generated for you. Choose your own — avoid your full real name.'}</p>
                {nameMsg && <p role="status" className="text-[12.5px] mt-1">{nameMsg}</p>}
              </Card>
              <Card title="What other members see" icon={ShieldCheck}>
                <div className="space-y-3">
                  <Switch checked={mine.share_study} onChange={(v) => void saveProfile({ share_study: v }, v ? 'Your statistics are visible again.' : 'Your statistics are now hidden.')} label="Show my study hours, Atlas and achievements" description="Off by default. You stay in the member list and can choose to share your statistics." />
                  <Switch checked={mine.share_nova} onChange={(v) => void saveProfile({ share_nova: v, ...(v ? { nova_best: game.novaBest, nova_form: game.novaForm, nova_aura: game.novaAura } : {}) }, v ? 'Nova is now shared.' : 'Nova is no longer shared; its values were removed from the server.')} label="Share Nova (reflects my grades)" description="Nova evolves with your official report averages, so it reveals academic performance. Off by default. Turning it off removes the published Nova values." />
                </div>
                <ul className="mt-4 text-[12px] text-muted list-disc pl-4 space-y-1">
                  <li>Your username is visible to members. Your Atlas form and study statistics are private unless you enable sharing.</li>
                  <li>Never visible: your email, grades, GPA, report cards, assignments, timetable or any record.</li>
                  <li>Study hours come from your synced timer and logged sessions. Logged time cannot be verified by anyone, so ranks are based on trust; duplicates and overlapping sessions count once, and at most 10 hours a day count.</li>
                  <li>Deleting your account removes your Community profile immediately.</li>
                </ul>
              </Card>
            </div>
          )}
        </>
      )}
    </div>
  );
}
