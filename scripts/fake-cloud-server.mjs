/**
 * TEST-ONLY stand-in for Supabase, used by the desktop E2E (scripts/e2e.mjs) to drive the real account screens.
 *
 * What is real: the database. It runs the project's actual migrations (supabase/migrations/*.sql) on a throwaway
 * PostgreSQL 16 server, and every data request runs as role `authenticated` with that user's JWT claims, exactly like
 * PostgREST — so Row Level Security, sync_push conflict handling, the version guard and quotas are the real ones.
 *
 * What is simulated: Supabase Auth (passwords, sessions, 6-digit email codes) and the HTTP/Realtime layer. "Emails"
 * are kept in an in-memory mailbox that the test reads at GET /_mail. Never deployed, never bundled into the app.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { startPostgres, userClient } from '../tests/helpers/pg.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function startFakeCloud() {
  const server = await startPostgres();
  const admin = new pg.Client(server.conn);
  await admin.connect();
  await admin.query(fs.readFileSync(path.join(root, 'supabase/test/supabase-shim.sql'), 'utf8'));
  for (const f of fs.readdirSync(path.join(root, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort()) await admin.query(fs.readFileSync(path.join(root, 'supabase/migrations', f), 'utf8'));

  /** email -> { id, password, name, confirmed, code, codeType } */
  const users = new Map();
  const tokens = new Map(); // token -> user id
  const mail = []; // { to, type, code, at }
  const sendCode = (u, type) => {
    u.code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    u.codeType = type;
    mail.push({ to: u.email, type, code: u.code, at: Date.now() });
  };
  const issue = (u) => {
    const t = crypto.randomBytes(24).toString('hex');
    tokens.set(t, u.id);
    return { token: t, user: { id: u.id, email: u.email, confirmed: u.confirmed, name: u.name } };
  };
  const asUser = async (uid, fn) => {
    const c = await userClient(server.conn, uid);
    try {
      return await fn(c);
    } finally {
      await c.end();
    }
  };
  const fail = (message, status = 400) => Object.assign(new Error(message), { status });

  const routes = {
    async signup({ email, password, name, invite }) {
      email = String(email).toLowerCase();
      if (String(password).length < 10) throw fail('Password should be at least 10 characters. weak_password');
      if (users.get(email)?.confirmed) throw fail('User already registered');
      let u = users.get(email);
      if (!u) {
        // Like Supabase Auth: the account row is created at sign-up (unconfirmed), with the metadata the app sent, so the
        // real invitation trigger from the migrations decides. A refusal surfaces as Auth's generic database error.
        u = { id: crypto.randomUUID(), email, confirmed: false };
        try {
          await admin.query('insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,$3)', [u.id, email, JSON.stringify({ name: String(name ?? '').slice(0, 80), invite_code: invite ?? null })]);
        } catch (e) {
          if (/INVITATION_/.test(e.message)) throw fail('Database error saving new user', 500);
          throw e;
        }
      }
      Object.assign(u, { password, name: String(name ?? '').slice(0, 80) });
      users.set(email, u);
      sendCode(u, 'signup');
      return { needsConfirmation: true };
    },
    async resend({ email }) {
      const u = users.get(String(email).toLowerCase());
      const last = mail.filter((m) => m.to === u?.email).at(-1);
      if (last && Date.now() - last.at < 2000) throw fail('For security purposes, you can only request this after a few seconds. over_email_send_rate_limit', 429);
      if (u && !u.confirmed) sendCode(u, 'signup');
      return {};
    },
    async verify({ email, code, type }) {
      const u = users.get(String(email).toLowerCase());
      if (!u || !u.code || u.code !== String(code) || (type === 'email' ? u.codeType !== 'signup' : u.codeType !== 'recovery')) throw fail('Token has expired or is invalid', 403);
      u.code = null;
      if (!u.confirmed) {
        u.confirmed = true;
        await admin.query('update auth.users set email_confirmed_at = now() where id = $1', [u.id]);
      }
      return issue(u);
    },
    async signin({ email, password }) {
      const u = users.get(String(email).toLowerCase());
      if (!u || u.password !== password) throw fail('Invalid login credentials');
      if (!u.confirmed) throw fail('Email not confirmed');
      return issue(u);
    },
    async recover({ email }) {
      const u = users.get(String(email).toLowerCase());
      if (u?.confirmed) sendCode(u, 'recovery');
      return {}; // same answer whether or not the account exists
    },
    async password({ password }, uid) {
      if (String(password).length < 10) throw fail('Password should be at least 10 characters. weak_password');
      for (const u of users.values()) if (u.id === uid) u.password = password;
      return {};
    },
    async signout({ scope }, uid, token) {
      if (scope === 'global') for (const [t, id] of tokens) id === uid && tokens.delete(t);
      else tokens.delete(token);
      return {};
    },
    async user(_a, uid) {
      for (const u of users.values()) if (u.id === uid) return { id: u.id, email: u.email, confirmed: u.confirmed, name: u.name };
      return null;
    },
    push: ({ changes }, uid) => asUser(uid, async (c) => (await c.query('select public.sync_push($1::jsonb) r', [JSON.stringify(changes)])).rows[0].r),
    pull: ({ since, limit }, uid) =>
      asUser(uid, async (c) => (await c.query('select tbl,id,data,deleted,rev::int as rev,client_updated_at,device_id,schema_version from sync_records where rev > $1 order by rev limit $2', [since, Math.min(limit, 1000)])).rows.map((x) => ({ ...x, client_updated_at: x.client_updated_at ? new Date(x.client_updated_at).toISOString() : null }))),
    counts: (_a, uid) => asUser(uid, async (c) => (await c.query('select public.sync_counts() c')).rows[0].c),
    // Only the community functions may be called by name (like PostgREST exposing only granted functions).
    rpc: ({ name, args }, uid) => {
      const params = { community_directory: ['search', 'max_rows'], community_leaderboard: ['board', 'max_rows'], community_update_profile: ['patch'] }[name];
      if (!params) throw fail('function not found', 404);
      const casts = { patch: '::jsonb', max_rows: '::int' };
      const sql = `select public.${name}(${params.map((p, i) => `$${i + 1}${casts[p] ?? ''}`).join(',')}) r`;
      return asUser(uid, async (c) => (await c.query(sql, params.map((p) => (p === 'patch' ? JSON.stringify(args?.[p] ?? {}) : args?.[p] ?? null)))).rows[0].r);
    },
    usage: (_a, uid) => asUser(uid, async (c) => (await c.query('select public.account_usage() u')).rows[0].u),
    registerDevice: ({ device_id, name, platform }, uid) => asUser(uid, (c) => c.query('insert into devices(device_id,name,platform,last_seen) values ($1,$2,$3,now()) on conflict (user_id,device_id) do update set name=excluded.name, last_seen=now()', [device_id, name, platform]).then(() => ({}))),
    devices: (_a, uid) => asUser(uid, async (c) => (await c.query('select device_id,name,platform,last_seen,receives_reminders, push_endpoint is not null as push from devices order by last_seen desc')).rows),
    removeDevice: ({ device_id }, uid) => asUser(uid, (c) => c.query('delete from devices where device_id = $1', [device_id]).then(() => ({}))),
    async deleteAccount(_a, uid) {
      await asUser(uid, (c) => c.query('select public.delete_my_account()'));
      for (const [e, u] of users) if (u.id === uid) users.delete(e);
      for (const [t, id] of tokens) id === uid && tokens.delete(t);
      return {};
    },
  };
  const open = new Set(['signup', 'resend', 'verify', 'signin', 'recover']);

  const httpServer = http.createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url, 'http://x');
      // Test-only owner action: create invitation codes the way the owner does in the SQL editor.
      if (req.method === 'GET' && url.pathname === '/_invite') return send(200, (await admin.query('select code from private.create_invitations($1, $2, 1, $3)', [Number(url.searchParams.get('n') ?? 1), Number(url.searchParams.get('days') ?? 14), 'e2e'])).rows.map((r) => r.code));
      if (req.method === 'GET' && url.pathname === '/_mail') return send(200, mail.filter((m) => !url.searchParams.get('to') || m.to === url.searchParams.get('to')));
      const name = url.pathname.slice(1);
      if (req.method !== 'POST' || !routes[name]) return send(404, { message: 'not found' });
      let body = '';
      for await (const chunk of req) body += chunk;
      const args = body ? JSON.parse(body) : {};
      const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
      const uid = tokens.get(token) ?? null;
      if (!open.has(name) && !uid) return send(401, { message: 'JWT expired or invalid' });
      send(200, { data: (await routes[name](args, uid, token)) ?? null });
    } catch (e) {
      send(e.status ?? 400, { message: e.message });
    }
  });
  await new Promise((r) => httpServer.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${httpServer.address().port}`;
  return {
    url,
    admin,
    mail: (to) => mail.filter((m) => !to || m.to === to),
    invite: async (n = 1) => (await admin.query('select code from private.create_invitations($1, 14, 1, $2)', [n, 'e2e'])).rows.map((r) => r.code),
    async stop() {
      httpServer.close();
      await admin.end().catch(() => {});
      await server.stop();
    },
  };
}
