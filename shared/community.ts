/**
 * 2.2.2 Community & leaderboards — client side. The server computes study hours, Atlas forms and achievement counts
 * from synced records (supabase/migrations/20261209000000_v222_security_community.sql); the app only publishes its
 * chosen looks and privacy choices. Nothing here sends e-mail addresses, grades or records.
 */
export type Board = 'week' | 'month' | 'all' | 'atlas' | 'nova' | 'ascension' | 'achievements';
export const BOARDS: { id: Board; label: string; short: string; unit: string; hint: string }[] = [
  { id: 'week', label: 'This week', short: 'Week', unit: 'h', hint: 'Study hours since Monday (your time zone). At most 10 h a day count.' },
  { id: 'month', label: 'This month', short: 'Month', unit: 'h', hint: 'Study hours this calendar month. At most 10 h a day count.' },
  { id: 'all', label: 'All time', short: 'All time', unit: 'h', hint: 'All study hours. At most 10 h a day count.' },
  { id: 'atlas', label: 'Atlas evolution', short: 'Atlas', unit: '', hint: 'Atlas form reached from study time (ties: more hours first).' },
  { id: 'nova', label: 'Nova evolution', short: 'Nova', unit: '', hint: 'Only students who chose to share Nova (it reflects grades).' },
  { id: 'ascension', label: 'Galactic Ascension', short: 'Ascension', unit: 'pts', hint: 'Highest companion rarity reached, then forms unlocked.' },
  { id: 'achievements', label: 'Achievements', short: 'Awards', unit: '', hint: 'Achievements unlocked. Grade-based awards count only if you share Nova.' },
];
export interface Member { username: string; me: boolean; atlas_form: number | null; atlas_aura: string | null; nova_form: number | null; nova_aura: string | null; stats_hidden?: boolean }
export interface BoardRow extends Member { rank: number; value: number }
export interface Mine { share_study: boolean; share_nova: boolean; username: string; username_chosen: boolean; week_hours: number; month_hours: number; all_hours: number; atlas_stage: number; achievements: number }
export interface Leaderboard { board: Board; eligible: number; ranked?: number; rows: BoardRow[]; me: { rank: number; value: number; username: string } | null; mine: Mine | null }
export interface Directory { total: number; members: Member[] }
export interface ProfilePatch { username?: string; share_study?: boolean; share_nova?: boolean; timezone?: string; atlas_form?: number | null; atlas_aura?: string | null; nova_best?: number | null; nova_form?: number | null; nova_aura?: string | null }

export const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{2,19}$/;

/** Server error → sentence. */
export function communityError(e: unknown): Error {
  const m = String((e as any)?.message ?? e ?? '');
  if (/NOT_A_MEMBER/.test(m)) return new Error('Sign in with a confirmed Student Hub account to see the community.');
  if (/RATE_LIMITED/.test(m)) return new Error('Too many requests — try again in a minute.');
  if (/USERNAME_TAKEN/.test(m)) return new Error('That username is taken. Try another.');
  if (/USERNAME_INVALID/.test(m)) return new Error('Usernames are 3–20 letters, digits, dots, dashes or underscores, starting with a letter or digit.');
  if (/function .*community_|does not exist|PGRST202|function not found/i.test(m)) return new Error('The Community is not set up on this Student Hub cloud yet (the 2.2.2 database update has not been applied).');
  if (/fetch|network|offline|timeout/i.test(m)) return new Error('Offline — the Community needs a connection.');
  return new Error(m.replace(/^[A-Z_]+:\s*/, '') || 'Something went wrong.');
}

/** Values the app publishes about itself: looks only, and Nova only with consent. */
export function publishedLooks(g: { atlasForm: number; atlasAura: string | null; novaBest: number; novaForm: number; novaAura: string | null }, shareNova: boolean, timezone: string): ProfilePatch {
  return {
    timezone,
    atlas_form: g.atlasForm,
    atlas_aura: g.atlasAura,
    ...(shareNova ? { nova_best: g.novaBest, nova_form: g.novaForm, nova_aura: g.novaAura } : {}),
  };
}

export interface Rpc { rpc(name: string, args: Record<string, unknown>): Promise<any> }
export const COMMUNITY_CMDS = new Set(['community', 'leaderboard', 'communityProfile']);
/** The three community calls, shared by the Mac app, the web app and tests. */
export async function communityCommand(c: Rpc, cmd: string, a: any): Promise<any> {
  try {
    switch (cmd) {
      case 'community':
        return (await c.rpc('community_directory', { search: String(a?.search ?? '').slice(0, 40), max_rows: 200 })) as Directory;
      case 'leaderboard':
        return (await c.rpc('community_leaderboard', { board: a?.board, max_rows: 50 })) as Leaderboard;
      case 'communityProfile':
        return await c.rpc('community_update_profile', { patch: a?.patch ?? {} });
    }
  } catch (e) {
    throw communityError(e);
  }
  throw new Error('Unknown command');
}
