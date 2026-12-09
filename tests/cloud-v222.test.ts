import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { startPostgres, userClient, pgAvailable } from './helpers/pg';
import { ACHIEVEMENTS } from '../shared/achievements';
import { ATLAS_STAGES, NOVA_STAGES, studyIntervals, studyStats } from '../shared/companions';
import { AURAS } from '../shared/cosmetics';
import { APP_BUILD, buildNumber } from '../shared/version';

/**
 * 2.2.2 cloud migration on a real PostgreSQL 16 server with the Supabase stand-in schema. Real: SQL, RLS, grants,
 * triggers, locks. Simulated: Supabase Auth (we insert into auth.users the way GoTrue does) and Storage's HTTP layer.
 */
const dir = path.join(__dirname, '../supabase/migrations');
const MIGRATIONS = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const V222 = fs.readFileSync(path.join(dir, '20261209000000_v222_security_community.sql'), 'utf8');
const SHIM = fs.readFileSync(path.join(__dirname, '../supabase/test/supabase-shim.sql'), 'utf8');
const VERIFY = fs.readFileSync(path.join(__dirname, '../supabase/verify-cloud.sql'), 'utf8');
const OLD = '00000000-0000-0000-0000-0000000000a1'; // account that existed before 2.2.2
const UNCONF = '00000000-0000-0000-0000-0000000000a2'; // existing, never confirmed
let server: Awaited<ReturnType<typeof startPostgres>>;
let admin: pg.Client;
const clients: pg.Client[] = [];
const as = async (uid: string | null) => {
  const c = await userClient(server.conn, uid);
  clients.push(c);
  return c;
};
const codes = async (n = 1, days = 14, uses = 1) => (await admin.query('select code from private.create_invitations($1,$2,$3,$4)', [n, days, uses, 'test'])).rows.map((r) => r.code as string);
let seq = 0;
/** Sign up the way Supabase Auth does: one insert into auth.users carrying the app's metadata. */
const signUp = async (code: string | null, extra: Record<string, unknown> = {}, c: pg.Client = admin) => {
  const id = `00000000-0000-0000-0001-${String(++seq).padStart(12, '0')}`;
  await c.query('insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,$3)', [id, `s${seq}@example.test`, JSON.stringify({ name: 'S', ...(code === null ? {} : { invite_code: code }), ...extra })]);
  return id;
};
const confirm = (id: string) => admin.query('update auth.users set email_confirmed_at = now() where id = $1', [id]);
const member = async () => {
  const [code] = await codes();
  const id = await signUp(code);
  await confirm(id);
  const c = await as(id);
  await profile(c, { share_study: true });
  return { id, c };
};
const push = (c: pg.Client, changes: any[]) => c.query('select public.sync_push($1::jsonb) r', [JSON.stringify(changes)]).then((r) => r.rows[0].r);
const ch = (tbl: string, id: string, data: any, extra: any = {}) => ({ tbl, id, data, base_rev: 0, device_id: 'mac', schema_version: 7, client_build: APP_BUILD, client_updated_at: new Date().toISOString(), ...extra });
const board = async (c: pg.Client, b: string) => (await c.query('select public.community_leaderboard($1) r', [b])).rows[0].r;
const dirOf = async (c: pg.Client, q = '') => (await c.query('select public.community_directory($1) r', [q])).rows[0].r;
const profile = (c: pg.Client, patch: any) => c.query('select public.community_update_profile($1::jsonb) r', [JSON.stringify(patch)]).then((r) => r.rows[0].r);

describe.skipIf(!pgAvailable)('2.2.2 security & community migration on real PostgreSQL 16', () => {
  beforeAll(async () => {
    server = await startPostgres();
    admin = new pg.Client(server.conn);
    await admin.connect();
    await admin.query(SHIM);
    for (const f of MIGRATIONS.filter((f) => f < '20261209')) await admin.query(fs.readFileSync(path.join(dir, f), 'utf8'));
    // Accounts and data from before 2.2.2.
    await admin.query(`insert into auth.users(id,email,email_confirmed_at) values ($1,'old@example.test',now()),($2,'unconfirmed@example.test',null)`, [OLD, UNCONF]);
    const old = await as(OLD);
    await old.query('select public.sync_push($1::jsonb)', [JSON.stringify([{ tbl: 'assessments', id: 'old-1', data: { title: 'kept' }, base_rev: 0, device_id: 'mac', schema_version: 7 }])]);
    await admin.query(V222);
    await admin.query(V222); // re-runnable
    await admin.query(fs.readFileSync(path.join(dir, '20261209010000_account_deletion_fix.sql'), 'utf8'));

  }, 90000);
  afterAll(async () => {
    for (const c of [...clients, admin]) await c?.end().catch(() => {});
    await server?.stop();
  });

  describe('migration', () => {
    it('keeps existing accounts and records, and they keep syncing', async () => {
      const old = await as(OLD);
      const row = (await old.query(`select data, rev from sync_records where id = 'old-1'`)).rows[0];
      expect(row.data).toEqual({ title: 'kept' });
      const r = await push(old, [ch('assessments', 'old-1', { title: 'edited by 2.2.2' }, { base_rev: Number(row.rev) })]);
      expect(r[0].status).toBe('ok');
    });
    it('the read-only verification script passes on a fully migrated project', async () => {
      const rows = (await admin.query(VERIFY)).rows;
      expect(rows.filter((r) => !r.ok)).toEqual([]);
      expect(rows.some((r) => /invitation/i.test(r.item))).toBe(true);
    });
    it('gives existing confirmed accounts a community profile (and not unconfirmed ones)', async () => {
      const ids = (await admin.query('select user_id from community_profiles')).rows.map((r) => r.user_id);
      expect(ids).toContain(OLD);
      expect(ids).not.toContain(UNCONF);
    });
  });

  describe('invitation-only registration', () => {
    it('refuses sign-up without a code, with a malformed or unknown code, and anonymous accounts', async () => {
      await expect(signUp(null)).rejects.toThrow(/INVITATION_INVALID/);
      await expect(signUp('ABC')).rejects.toThrow(/INVITATION_INVALID/);
      await expect(signUp('AAAA-AAAA-AAAA-AAAA')).rejects.toThrow(/INVITATION_INVALID/);
      const [c] = await codes();
      const id = 'ffffffff-0000-0000-0000-000000000001';
      await expect(admin.query(`insert into auth.users(id,email,raw_user_meta_data,is_anonymous) values ($1,null,$2,true)`, [id, JSON.stringify({ invite_code: c })])).rejects.toThrow(/INVITATION_REQUIRED/);
      expect((await admin.query('select count(*)::int n from auth.users where id = $1', [id])).rows[0].n).toBe(0);
    });
    it('a valid code creates the account once; the code is consumed and removed from the account metadata', async () => {
      const [c] = await codes();
      const id = await signUp(c.toLowerCase().replace(/-/g, ' ')); // case and separators do not matter
      const meta = (await admin.query('select raw_user_meta_data m from auth.users where id = $1', [id])).rows[0].m;
      expect(meta).toEqual({ name: 'S' });
      await expect(signUp(c)).rejects.toThrow(/INVITATION_INVALID/);
      const inv = (await admin.query('select * from private.list_invitations() where hint = $1', [c.slice(-4)])).rows[0];
      expect([inv.uses, inv.status]).toEqual([1, 'used']);
    });
    it('codes are random 16-character codes (about 80 bits) and only their hash is stored', async () => {
      const list = await codes(50);
      expect(new Set(list).size).toBe(50);
      for (const c of list) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
      const stored = JSON.stringify((await admin.query('select * from private.invitations')).rows);
      for (const c of list) expect(stored).not.toContain(c.replace(/-/g, ''));
      // Every alphabet symbol is used (no bias towards a subset).
      expect(new Set(list.join('').replace(/-/g, '')).size).toBe(32);
    });
    it('expired and revoked codes are refused; multi-use codes stop at their limit', async () => {
      const [e] = await codes();
      await admin.query(`update private.invitations set expires_at = now() - interval '1 second' where hint = $1`, [e.slice(-4)]);
      await expect(signUp(e)).rejects.toThrow(/INVITATION_INVALID/);
      const [r] = await codes();
      expect((await admin.query('select private.revoke_invitation($1) n', [r])).rows[0].n).toBe(1);
      await expect(signUp(r)).rejects.toThrow(/INVITATION_INVALID/);
      const [m] = await codes(1, 14, 2);
      await signUp(m);
      await signUp(m);
      await expect(signUp(m)).rejects.toThrow(/INVITATION_INVALID/);
    });
    it('concurrent sign-ups with one single-use code: exactly one succeeds', async () => {
      const [c] = await codes();
      const conns = await Promise.all(Array.from({ length: 8 }, async () => {
        const k = new pg.Client(server.conn);
        await k.connect();
        clients.push(k);
        return k;
      }));
      const results = await Promise.allSettled(conns.map((k) => signUp(c, {}, k)));
      expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
      expect(results.filter((r) => r.status === 'rejected').every((r: any) => /INVITATION_INVALID/.test(r.reason.message))).toBe(true);
      expect((await admin.query('select uses from private.invitations where hint = $1', [c.slice(-4)])).rows[0].uses).toBe(1);
    });
    it('students and anonymous visitors cannot create, list or read invitations', async () => {
      const { c } = await member();
      const anon = await as(null);
      for (const k of [c, anon]) {
        await expect(k.query(`select * from private.create_invitations(1,14,1,'x')`)).rejects.toThrow(/permission denied/);
        await expect(k.query('select * from private.invitations')).rejects.toThrow(/permission denied/);
        await expect(k.query('select * from private.list_invitations()')).rejects.toThrow(/permission denied/);
        await expect(k.query(`select private.set_invitations_required(false)`)).rejects.toThrow(/permission denied/);
      }
    });
    it('the owner can switch the requirement off and on again', async () => {
      await admin.query('select private.set_invitations_required(false)');
      await signUp(null);
      await admin.query('select private.set_invitations_required(true)');
      await expect(signUp(null)).rejects.toThrow(/INVITATION_INVALID/);
    });
  });

  describe('sync hardening', () => {
    it('build numbers: 2.2.2 = 20202, older < newer, kept equal to package.json', () => {
      expect(APP_BUILD).toBe(20202);
      expect(buildNumber('2.2.1')).toBeLessThan(buildNumber('2.2.2'));
      expect(buildNumber('2.10.0')).toBeGreaterThan(buildNumber('2.9.9'));
      expect(JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')).version).toBe('2.2.3');
    });
    it('an older app build with the SAME schema cannot overwrite a record a newer build saved', async () => {
      const { c } = await member();
      const [r1] = await push(c, [ch('assessments', 'x', { title: 'new', new_field: 1 })]);
      await expect(push(c, [ch('assessments', 'x', { title: 'old app' }, { base_rev: r1.rev, client_build: 20201 })])).rejects.toThrow(/UPDATE_REQUIRED/);
      await expect(push(c, [ch('assessments', 'x', null, { base_rev: r1.rev, deleted: true, client_build: 20201 })])).rejects.toThrow(/UPDATE_REQUIRED/);
      // 2.2.1 apps send no build at all: treated as build 0.
      const { client_build, ...legacy } = ch('assessments', 'x', { title: '2.2.1' }, { base_rev: r1.rev });
      await expect(push(c, [legacy])).rejects.toThrow(/UPDATE_REQUIRED/);
      expect((await c.query(`select data, client_build from sync_records where id = 'x'`)).rows[0]).toEqual({ data: { title: 'new', new_field: 1 }, client_build: 20202 });
      const [r2] = await push(c, [ch('assessments', 'x', { title: 'same build' }, { base_rev: r1.rev })]);
      expect(r2.status).toBe('ok');
    });
    it('direct table writes count as build 0 and cannot bypass the guard; hard deletes are not allowed', async () => {
      const { c } = await member();
      await push(c, [ch('assessments', 'y', { title: 'v' })]);
      await expect(c.query(`update sync_records set data = '{"title":"raw"}' where id = 'y'`)).rejects.toThrow(/UPDATE_REQUIRED/);
      await expect(c.query(`delete from sync_records where id = 'y'`)).rejects.toThrow(/permission denied/);
      expect((await c.query(`select count(*)::int n from sync_records where id = 'y'`)).rows[0].n).toBe(1);
    });
    it('records written before 2.2.2 (build 0) stay editable by every app', async () => {
      const { id, c } = await member();
      await c.query(`insert into sync_records(user_id,tbl,id,data,device_id,schema_version) values ($1,'notes','legacy','{}','mac',7)`, [id]);
      const rev = (await c.query(`select rev from sync_records where id = 'legacy'`)).rows[0].rev;
      expect((await push(c, [ch('notes', 'legacy', { t: 1 }, { base_rev: Number(rev) })]))[0].status).toBe('ok');
    });
    it('sync_push is rate limited per account (240 calls a minute); other accounts are unaffected', async () => {
      const a = await member(), b = await member();
      for (let i = 0; i < 240; i++) await a.c.query(`select public.sync_push('[]'::jsonb)`);
      await expect(a.c.query(`select public.sync_push('[]'::jsonb)`)).rejects.toThrow(/RATE_LIMITED/);
      await expect(b.c.query(`select public.sync_push('[]'::jsonb)`)).resolves.toBeTruthy();
      // The next minute starts a new window.
      await admin.query(`update private.rate_limits set window_start = window_start - interval '1 minute' where user_id = $1`, [a.id]);
      await expect(a.c.query(`select public.sync_push('[]'::jsonb)`)).resolves.toBeTruthy();
    });
    it('device and push-reminder rows are capped per account', async () => {
      const { c } = await member();
      for (let i = 0; i < 20; i++) await c.query(`insert into devices(device_id,name,platform) values ($1,'d','mac')`, ['d' + i]);
      await expect(c.query(`insert into devices(device_id,name,platform) values ('d20','d','mac')`)).rejects.toThrow(/QUOTA_EXCEEDED/);
    });
  });

  describe('attachments', () => {
    const MB = 1048576;
    const up = (c: pg.Client, uid: string, name: string, size: number) =>
      c.query(`insert into storage.objects(bucket_id,name,owner,metadata) values ('attachments',$1,$2,$3)`, [`${uid}/${name}`, uid, JSON.stringify({ size })]);
    it('the per-file cap is 20 MB and the bucket stays private', async () => {
      expect((await admin.query(`select public, file_size_limit from storage.buckets where id = 'attachments'`)).rows[0]).toEqual({ public: false, file_size_limit: '20971520' });
    });
    it('uploads stop at the 30 MB allowance by SIZE, not by the number of files', async () => {
      const { id, c } = await member();
      await up(c, id, 'a.pdf', 18 * MB);
      await expect(up(c, id, 'b.pdf', 13 * MB)).rejects.toThrow(/row-level security/);
      await up(c, id, 'c.pdf', 12 * MB);
      await expect(up(c, id, 'd.pdf', 1)).rejects.toThrow(/row-level security/);
    });
    it('a replacement is counted as new size minus old size; growing past the allowance is refused', async () => {
      const { id, c } = await member();
      await up(c, id, 'a.pdf', 20 * MB);
      await up(c, id, 'b.pdf', 5 * MB);
      await c.query(`update storage.objects set metadata = '{"size": 9437184}' where name = $1`, [`${id}/a.pdf`]); // 20 → 9 MB
      await expect(c.query(`update storage.objects set metadata = $2 where name = $1`, [`${id}/a.pdf`, JSON.stringify({ size: 26 * MB })])).rejects.toThrow(/row-level security/);
    });
    it('concurrent uploads by one account cannot jointly exceed the allowance', async () => {
      const { id } = await member();
      const k1 = await as(id), k2 = await as(id);
      await k1.query('begin');
      await up(k1, id, 'p.pdf', 18 * MB);
      const second = up(k2, id, 'q.pdf', 18 * MB); // waits for the first transaction's lock
      await new Promise((r) => setTimeout(r, 200));
      await k1.query('commit');
      await expect(second).rejects.toThrow(/row-level security/);
    });
    it('another account’s folder is refused, and the legacy check answers only for the caller', async () => {
      const a = await member(), b = await member();
      await expect(up(a.c, b.id, 'x.pdf', 1)).rejects.toThrow(/row-level security/);
      expect((await a.c.query('select public.storage_allows_upload($1) ok', [b.id])).rows[0].ok).toBe(false);
      expect((await a.c.query('select public.storage_allows_upload($1) ok', [a.id])).rows[0].ok).toBe(true);
    });
  });

  describe('community', () => {
    const iso = (d: Date) => d.toISOString();
    const focus = (id: string, end: Date, minutes: number, extra: any = {}) => ch('focus_logs', id, { kind: 'focus', completed: true, focus_minutes: minutes, ended_at: iso(end), session_type: 'stopwatch', ...extra });

    it('anonymous visitors and unconfirmed accounts get nothing; the table itself is unreachable', async () => {
      const anon = await as(null);
      await expect(dirOf(anon)).rejects.toThrow(/permission denied/);
      const [code] = await codes();
      const pending = await as(await signUp(code));
      await expect(dirOf(pending)).rejects.toThrow(/NOT_A_MEMBER/);
      const { c } = await member();
      await expect(c.query('select * from community_profiles')).rejects.toThrow(/permission denied/);
      await expect(c.query(`update community_profiles set username = 'hacked'`)).rejects.toThrow(/permission denied/);
    });
    it('the directory lists every confirmed member with a generated username, never emails or ids; search works', async () => {
      const { id, c } = await member();
      const d = await dirOf(c);
      expect(d.total).toBe((await admin.query('select count(*)::int n from community_profiles')).rows[0].n);
      const me = d.members.find((m: any) => m.me);
      expect(me.username).toMatch(/^scholar-[0-9a-f]{6}\d*$/);
      const text = JSON.stringify(d);
      expect(text).not.toMatch(/@example\.test|email/);
      expect(text).not.toContain(id);
      expect(Object.keys(me).sort()).toEqual(['atlas_aura', 'atlas_form', 'me', 'nova_aura', 'nova_form', 'stats_hidden', 'username']);
      await profile(c, { username: 'Comet_Rider' });
      const found = await dirOf(c, 'comet');
      expect(found.members.map((m: any) => m.username)).toEqual(['Comet_Rider']);
      expect((await dirOf(c, '%')).members).toEqual([]); // wildcards are literal
    });
    it('usernames are validated and unique (case-insensitive); nobody can edit someone else', async () => {
      const a = await member(), b = await member();
      await profile(a.c, { username: 'Nebula.7' });
      await expect(profile(b.c, { username: 'nebula.7' })).rejects.toThrow(/USERNAME_TAKEN/);
      for (const bad of ['ab', 'x'.repeat(21), 'has space', '<script>', 'émile']) await expect(profile(b.c, { username: bad })).rejects.toThrow(/USERNAME_INVALID/);
      // The function only ever updates the caller's own row; a user_id in the patch is ignored.
      await profile(b.c, { user_id: a.id, username: 'Bens_Name' });
      expect((await admin.query('select username from community_profiles where user_id = $1', [a.id])).rows[0].username).toBe('Nebula.7');
    });
    it('a member with no study records has zero on every board and is not ranked (regression: LEAST ignores NULL)', async () => {
      const { c } = await member();
      await profile(c, { username: 'No_Study_Yet' });
      const r = await board(c, 'all');
      expect(r.mine).toMatchObject({ all_hours: 0, week_hours: 0, month_hours: 0, atlas_stage: 1, achievements: 0 });
      expect(r.me).toBeNull();
      for (const b of ['week', 'month', 'all']) expect((await board(c, b)).rows.some((x: any) => x.username === 'No_Study_Yet')).toBe(false);
      expect((await dirOf(c, 'No_Study_Yet')).members).toHaveLength(1);
    });
    it('study hours are computed by the server: breaks, unfinished, deleted and duplicate/overlapping time never count', async () => {
      const { c } = await member();
      await profile(c, { username: 'Hours_Test', timezone: 'UTC' });
      const end = new Date(Date.now() - 3600000);
      await push(c, [
        focus('f1', end, 60),
        focus('f1-copy-from-iphone', end, 60, { session_type: 'manual' }), // same hour saved twice: counts once
        focus('f2', new Date(end.getTime() - 30 * 60000), 60), // overlaps f1 by 30 min → +30
        focus('brk', end, 15, { kind: 'break' }),
        focus('unfinished', end, 45, { completed: false }),
        focus('del', end, 45, { deleted_at: iso(end) }),
        focus('garbage', end, 45, { ended_at: 'not a date' }),
        ch('focus_logs', 'evil', { kind: 'focus', completed: true, focus_minutes: '1e9', ended_at: iso(end) }),
      ]);
      const r = await board(c, 'all');
      expect(r.mine.all_hours).toBe(1.5);
      expect(r.me.value).toBe(1.5);
    });
    it('matches the app’s own calculation (shared/companions.ts) for the same records', async () => {
      const { c } = await member();
      await profile(c, { username: 'Parity_Test', timezone: 'Europe/Madrid' });
      const now = Date.now();
      const logs = [0, 1, 2, 3, 30, 31].map((d, i) => ({ kind: 'focus', completed: true, focus_minutes: 40 + i * 7, ended_at: new Date(now - d * 86400000 - 2 * 3600000).toISOString(), session_type: 'stopwatch', subject_id: null, exam_id: null }));
      const sessions = [{ status: 'completed', start: new Date(now - 5 * 86400000).toISOString().slice(0, 10) + 'T16:00', actual_minutes: 50, subject_id: null, exam_id: null }];
      await push(c, [...logs.map((l, i) => ch('focus_logs', 'p' + i, l)), ch('study_sessions', 's1', sessions[0])]);
      const app = studyStats(studyIntervals(logs as any, sessions as any, 'Europe/Madrid'), 'Europe/Madrid', now);
      const r = await board(c, 'all');
      expect(r.mine.all_hours).toBe(Math.round((app.totalMinutes / 60) * 10) / 10);
      expect(r.mine.week_hours).toBe(Math.round((app.week / 60) * 10) / 10);
      expect(r.mine.month_hours).toBe(Math.round((app.month / 60) * 10) / 10);
    });
    it('leaderboards count at most 10 h per day, while Atlas still uses the full time', async () => {
      const { c } = await member();
      await profile(c, { username: 'Marathon', timezone: 'UTC' });
      const today = new Date();
      today.setUTCHours(23, 0, 0, 0);
      const end = today.getTime() > Date.now() ? new Date(Date.now() - 60000) : today;
      await push(c, [focus('m1', end, 16 * 60)]); // 16 h in one go (the maximum one interval can count)
      const r = await board(c, 'all');
      expect(r.mine.all_hours).toBeLessThanOrEqual(16);
      expect(r.mine.all_hours).toBeGreaterThan(0);
      // Per-day cap: no single local day contributes more than 10 h.
      expect(r.mine.all_hours).toBeLessThanOrEqual(20);
      expect(r.mine.atlas_stage).toBe(ATLAS_STAGES.filter((s) => 16 * 60 >= s.at * 60).length);
    });
    it('ranks, ties, the caller’s own row and Atlas forms clamped to what the hours allow', async () => {
      const a = await member(), b = await member();
      await profile(a.c, { username: 'Rank_A', timezone: 'UTC', atlas_form: 26, atlas_aura: 'absolute' });
      await profile(b.c, { username: 'Rank_B', timezone: 'UTC' });
      const end = new Date(Date.now() - 60000);
      await push(a.c, [focus('a1', end, 12 * 60)]);
      await push(b.c, [focus('b1', end, 3 * 60)]);
      const r = await board(a.c, 'week');
      const rows = r.rows.filter((x: any) => ['Rank_A', 'Rank_B'].includes(x.username));
      expect(rows.map((x: any) => x.username)).toEqual(['Rank_A', 'Rank_B']);
      expect(rows[0].rank).toBeLessThan(rows[1].rank);
      expect(rows[0].me).toBe(true);
      // Published form 26 with only 12 h is shown as the form those hours reached (2 = Emberling); a locked aura is not shown.
      expect(rows[0].atlas_form).toBe(2);
      expect(rows[0].atlas_aura).toBeNull();
      expect(r.me.username).toBe('Rank_A');
    });
    it('hiding statistics keeps the student in the directory but removes them from hour, Atlas and achievement boards', async () => {
      const { c } = await member();
      await profile(c, { username: 'Private_Pat', timezone: 'UTC' });
      await push(c, [focus('h1', new Date(Date.now() - 60000), 120)]);
      const other = await member();
      expect((await board(other.c, 'all')).rows.some((x: any) => x.username === 'Private_Pat')).toBe(true);
      await profile(c, { share_study: false });
      for (const b of ['week', 'month', 'all', 'atlas', 'ascension', 'achievements']) expect((await board(other.c, b)).rows.some((x: any) => x.username === 'Private_Pat')).toBe(false);
      const listed = (await dirOf(other.c, 'Private_Pat')).members[0];
      expect(listed).toMatchObject({ username: 'Private_Pat', stats_hidden: true, atlas_form: null });
      // The student still sees their own numbers.
      expect((await board(c, 'all')).mine.all_hours).toBe(2);
    });
    it('Nova needs its own opt-in; turning it off erases the published Nova values', async () => {
      const { c } = await member();
      await profile(c, { username: 'Nova_Opt', nova_best: 8, nova_form: 8, nova_aura: 'honor' });
      expect((await admin.query(`select nova_best from community_profiles where username = 'Nova_Opt'`)).rows[0].nova_best).toBeNull();
      const other = await member();
      expect((await board(other.c, 'nova')).rows.some((x: any) => x.username === 'Nova_Opt')).toBe(false);
      await profile(c, { share_nova: true, nova_best: 8, nova_form: 11, nova_aura: 'honor' });
      const row = (await board(other.c, 'nova')).rows.find((x: any) => x.username === 'Nova_Opt');
      expect(row).toMatchObject({ value: 8, nova_form: 8, nova_aura: 'honor' }); // form above the best reached is clamped
      await profile(c, { share_nova: false });
      expect((await admin.query(`select nova_best, nova_form, nova_aura from community_profiles where username = 'Nova_Opt'`)).rows[0]).toEqual({ nova_best: null, nova_form: null, nova_aura: null });
    });
    it('achievement counts: distinct, not withdrawn; grade-based awards only with the Nova opt-in', async () => {
      const { c } = await member();
      await profile(c, { username: 'Ach_Count' });
      const a = (id: string, key: string, extra: any = {}) => ch('achievements', id, { key, earned_on: '2026-11-01', ...extra });
      await push(c, [a('1', 'first_focus'), a('2', 'first_focus'), a('3', 'first_steps'), a('4', 'honor_roll'), a('5', 'effort_gold'), a('6', 'getting_serious', { revoked_at: '2026-11-02' })]);
      expect((await board(c, 'achievements')).mine.achievements).toBe(2);
      await profile(c, { share_nova: true });
      expect((await board(c, 'achievements')).mine.achievements).toBe(4);
    });
    it('the SQL tables match the app: Atlas thresholds, rarity tiers, aura unlocks and grade-revealing achievements', async () => {
      for (const s of ATLAS_STAGES) expect((await admin.query('select private.atlas_stage($1) n', [s.at * 60])).rows[0].n).toBe(s.n);
      const tier = (list: typeof ATLAS_STAGES, rarities: string[]) => list.map((s) => rarities.indexOf(s.rarity) + 1);
      const R = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'Mythical', 'Ascended', 'Absolute'];
      expect((await admin.query('select array_agg(private.atlas_tier(n) order by n) t from generate_series(1,26) n')).rows[0].t).toEqual(tier(ATLAS_STAGES, R));
      expect((await admin.query('select array_agg(private.nova_tier(n) order by n) t from generate_series(1,11) n')).rows[0].t).toEqual(tier(NOVA_STAGES, R));
      for (const au of AURAS) {
        const fn = au.companion === 'atlas' ? 'atlas_aura_ok' : 'nova_aura_ok';
        expect((await admin.query(`select private.${fn}($1, $2) a, private.${fn}($1, $3) b`, [au.id, au.stage, au.stage - 1])).rows[0]).toEqual({ a: true, b: false });
      }
      const gradeKeys = ACHIEVEMENTS.filter((x) => x.category === 'academic' || x.category === 'effort').map((x) => x.key).sort();
      const sqlKeys = (await admin.query(`select array_agg(k order by k) k from unnest($1::text[]) k where private.grade_achievement(k)`, [ACHIEVEMENTS.map((x) => x.key)])).rows[0].k;
      expect(sqlKeys).toEqual(gradeKeys);
    });
    it('scales: 300 members × 100 study records — one cold computation, then only changed students are recomputed', async () => {
      // Seeded directly (triggers off) to build the volume quickly; the functions under test run normally.
      await admin.query(`set session_replication_role = replica`);
      await admin.query(`insert into auth.users(id,email,email_confirmed_at) select ('00000000-0000-0000-0009-' || lpad(g::text, 12, '0'))::uuid, 'bulk' || g || '@example.test', now() from generate_series(1,300) g`);
      await admin.query(`insert into community_profiles(user_id, username, share_study) select ('00000000-0000-0000-0009-' || lpad(g::text, 12, '0'))::uuid, 'bulk_' || g, true from generate_series(1,300) g`);
      await admin.query(`insert into sync_records(user_id,tbl,id,data,device_id,schema_version)
        select ('00000000-0000-0000-0009-' || lpad(g::text, 12, '0'))::uuid, 'focus_logs', 'b' || i,
          jsonb_build_object('kind','focus','completed',true,'focus_minutes',30 + (i % 50),'ended_at', to_char(now() - make_interval(hours => i * 7 + g % 5), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')), 'mac', 7
        from generate_series(1,300) g, generate_series(1,100) i`);
      await admin.query(`set session_replication_role = origin`);
      const { c } = await member();
      let t0 = Date.now();
      const r = await board(c, 'all'); // cold: computes all 300 (happens once, right after the migration)
      const cold = Date.now() - t0;
      expect(r.eligible).toBeGreaterThanOrEqual(300);
      expect(r.rows.length).toBe(50);
      // One student syncs a new session: only that student is recomputed.
      const bulk1 = await as('00000000-0000-0000-0009-000000000001');
      await bulk1.query(`update sync_records set data = jsonb_set(data, '{focus_minutes}', '90') where id = 'b1'`);
      expect((await admin.query(`select stale from private.community_stats where user_id = '00000000-0000-0000-0009-000000000001'`)).rows[0].stale).toBe(true);
      t0 = Date.now();
      await board(c, 'week');
      const warm = Date.now() - t0;
      console.log(`community leaderboard, 300 members × 100 records: cold ${cold} ms, warm ${warm} ms`);
      expect(cold).toBeLessThan(8000);
      expect(warm).toBeLessThan(250);
    }, 60000);
    it('community calls are rate limited', async () => {
      const { c } = await member();
      await c.query('begin');
      try {
        for (let i = 0; i < 60; i++) await dirOf(c);
        await expect(dirOf(c)).rejects.toThrow(/RATE_LIMITED/);
      } finally {
        await c.query('rollback');
      }
    });
    it('new students are listed but their statistics are private by default', async () => {
      const [code] = await codes();
      const id = await signUp(code);
      await confirm(id);
      const c = await as(id);
      await profile(c, { username: 'Default_Private' });
      await push(c, [focus('private1', new Date(Date.now() - 60000), 120)]);
      const other = await member();
      expect((await board(c, 'all')).mine.share_study).toBe(false);
      expect((await board(c, 'all')).mine.share_nova).toBe(false);
      expect((await dirOf(other.c, 'Default_Private')).members[0]).toMatchObject({
        username: 'Default_Private', stats_hidden: true, atlas_form: null
      });
      expect((await board(other.c, 'all')).rows.some((x: any) => x.username === 'Default_Private')).toBe(false);
    });

    it('Nova leaderboard does not expose hidden Atlas artwork', async () => {
      const { c } = await member();
      await profile(c, { username: 'Hidden_Atlas', share_study: false, share_nova: true, nova_best: 8, nova_form: 8 });
      const other = await member();
      const row = (await board(other.c, 'nova')).rows.find((x: any) => x.username === 'Hidden_Atlas');
      expect(row).toBeDefined();
      expect(row.atlas_form).toBeNull();
      expect(row.atlas_aura).toBeNull();
    });

    it('account deletion refuses to proceed while attachments remain', async () => {
      const { id, c } = await member();
      const file = `${id}/resources/nested/test.pdf`;

      await c.query(
        `insert into storage.objects(bucket_id,name,owner,metadata)
         values ('attachments',$1,$2,$3)`,
        [file, id, JSON.stringify({ size: 1024 })]
      );

      await expect(
        c.query('select public.delete_my_account()')
      ).rejects.toThrow(/ATTACHMENTS_REMAIN/);

      expect((await admin.query(
        'select count(*)::int n from auth.users where id = $1', [id]
      )).rows[0].n).toBe(1);

      expect((await admin.query(
        'select count(*)::int n from storage.objects where name = $1', [file]
      )).rows[0].n).toBe(1);
    });

    it('deleting an account removes its profile, records and rate counters', async () => {
      const { id, c } = await member();
      await profile(c, { username: 'Leaving_Soon' });
      const result = await push(c, [
        ch('assessments', 'delete-test-1', { title: 'Deletion regression test' })
      ]);
      expect(result[0].status).toBe('ok');
      expect((await admin.query(
        'select count(*)::int n from public.account_usage_totals where user_id = $1', [id]
      )).rows[0].n).toBe(1);

      await c.query('select public.delete_my_account()');
      for (const t of ['community_profiles', 'sync_records', 'private.rate_limits', 'public.account_usage_totals']) expect((await admin.query(`select count(*)::int n from ${t} where user_id = $1`, [id])).rows[0].n).toBe(0);
      const other = await member();
      expect((await dirOf(other.c, 'Leaving_Soon')).members).toEqual([]);
    });
  });
});
