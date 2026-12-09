import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

// Linux default; on a Mac with Homebrew PostgreSQL 16 set MYP_PG_BIN=$(brew --prefix postgresql@16)/bin. Skipped if absent.
const BIN = process.env.MYP_PG_BIN || '/usr/lib/postgresql/16/bin';
export const pgAvailable = fs.existsSync(path.join(BIN, 'postgres'));
// CI (and anyone who wants certainty) sets MYP_REQUIRE_PG=1: a missing PostgreSQL then FAILS the run instead of
// silently skipping the database suites.
if (!pgAvailable && process.env.MYP_REQUIRE_PG === '1') throw new Error(`MYP_REQUIRE_PG=1 but PostgreSQL 16 was not found in ${BIN} (set MYP_PG_BIN)`);

/** Start a throwaway PostgreSQL 16 server (runs as the unprivileged `postgres` user when we are root). */
export async function startPostgres() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myp-pg-'));
  fs.chmodSync(dir, 0o777);
  const asRoot = process.getuid?.() === 0;
  const run = (cmd: string, args: string[]) => (asRoot ? execFileSync('runuser', ['-u', 'postgres', '--', path.join(BIN, cmd), ...args], { stdio: 'pipe' }) : execFileSync(path.join(BIN, cmd), args, { stdio: 'pipe' }));
  run('initdb', ['-D', path.join(dir, 'data'), '-U', 'postgres', '--auth=trust', '-E', 'UTF8']);
  const port = 54000 + Math.floor(Math.random() * 900);
  const args = ['-D', path.join(dir, 'data'), '-p', String(port), '-k', dir, '-c', 'listen_addresses='];
  const proc: ChildProcess = asRoot ? spawn('runuser', ['-u', 'postgres', '--', path.join(BIN, 'postgres'), ...args], { stdio: 'ignore' }) : spawn(path.join(BIN, 'postgres'), args, { stdio: 'ignore' });
  const conn = { host: dir, port, user: 'postgres', database: 'postgres' };
  for (let i = 0; i < 100; i++) {
    try {
      const c = new pg.Client(conn);
      await c.connect();
      await c.end();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  return {
    conn,
    async stop() {
      proc.kill('SIGINT');
      await new Promise((r) => setTimeout(r, 300));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A client connected as role `authenticated` with a given user's JWT claims — the same thing PostgREST does per request. */
export async function userClient(conn: pg.ClientConfig, userId: string | null) {
  const c = new pg.Client(conn);
  await c.connect();
  await c.query(`set role ${userId ? 'authenticated' : 'anon'}`);
  if (userId) await c.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: userId, role: 'authenticated' })]);
  return c;
}
