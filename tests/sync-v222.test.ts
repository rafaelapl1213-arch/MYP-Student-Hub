import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { startPostgres, userClient, pgAvailable } from './helpers/pg';
import { PgTransport } from './helpers/pg-transport';
import { loadSql } from '../electron/db';
import { AppDatabase } from '../shared/db-core';
import { SyncEngine, mergeSyncedSettings, friendlyFileError, type SyncTransport } from '../shared/sync';
import { compareVersions, displayValue } from '../shared/conflict-view';

const dir = path.join(__dirname, '../supabase/migrations');
const SHIM = fs.readFileSync(path.join(__dirname, '../supabase/test/supabase-shim.sql'), 'utf8');
const ANA = '11111111-1111-1111-1111-1111111111aa';
let server: Awaited<ReturnType<typeof startPostgres>>;
const clients: pg.Client[] = [];
const noStore = { save: () => {} };

async function device(uid: string, name: string) {
  const db = await AppDatabase.fromBytes(await loadSql(), null, noStore);
  const c = await userClient(server.conn, uid);
  clients.push(c);
  return { db, t: new PgTransport(c, uid), sync: new SyncEngine(db, new PgTransport(c, uid), name) };
}

describe('settings merge and readable conflicts (pure)', () => {
  const defaults = { timezone: '', locale: 'en', study: { goal: 60 } } as any;
  it('a key still at its default never overrides the other side', () => {
    expect(mergeSyncedSettings({ timezone: '', locale: 'en' }, { timezone: 'Europe/Madrid', locale: 'en' }, defaults, true)).toMatchObject({ timezone: 'Europe/Madrid' });
    expect(mergeSyncedSettings({ timezone: 'Asia/Tokyo' }, { timezone: '' }, defaults, false)).toMatchObject({ timezone: 'Asia/Tokyo' });
  });
  it('keys customised on both sides take the newer one; different keys are combined', () => {
    expect(mergeSyncedSettings({ timezone: 'A/B', locale: 'es' }, { timezone: 'C/D', locale: 'en' }, defaults, true)).toMatchObject({ timezone: 'A/B', locale: 'es' });
    expect(mergeSyncedSettings({ timezone: 'A/B', locale: 'en' }, { timezone: 'C/D', locale: 'fr' }, defaults, false)).toMatchObject({ timezone: 'C/D', locale: 'fr' });
  });
  it('conflict comparisons list only changed fields with plain labels and values', () => {
    const v = compareVersions(
      { id: 'a1', title: 'Essay', due_date: '2027-01-15', completed: false, updated_at: '2027-01-01T10:00:00Z', subject_id: 's1' },
      { id: 'a1', title: 'Essay draft', due_date: '2027-01-15', completed: true, updated_at: '2027-01-02T10:00:00Z', subject_id: 's2' },
    );
    expect(v.rows.map((r) => [r.label, r.mine, r.theirs])).toEqual([['Title', 'Essay', 'Essay draft'], ['Completed', 'No', 'Yes']]);
    expect(compareVersions({ title: 'x' }, null)).toMatchObject({ deletedTheirs: true });
    expect(displayValue(null)).toBe('—');
    expect(displayValue({ a: 1, b: 2 })).toBe('2 setting(s)');
  });
  it('storage errors are explained in plain words', () => {
    expect(friendlyFileError('new row violates row-level security policy')).toMatch(/cloud space for documents is full/);
    expect(friendlyFileError('Failed to fetch')).toMatch(/no connection/);
  });
});

describe('document upload status and Verify cloud copy (simulated storage)', () => {
  class Files implements SyncTransport {
    stored = new Map<string, number>();
    fail = '';
    async userId() { return 'u1'; }
    async push() { return []; }
    async pull() { return []; }
    async counts() { return {}; }
    async uploadFile(p: string, bytes: Uint8Array) {
      if (this.fail) throw new Error(this.fail);
      this.stored.set(p, bytes.byteLength);
    }
    async listFiles(prefix: string) {
      return [...this.stored].filter(([n]) => n.startsWith(prefix)).map(([name, size]) => ({ name, size }));
    }
  }
  const setup = async () => {
    const db = await AppDatabase.fromBytes(await loadSql(), null, noStore);
    const t = new Files();
    const e = new SyncEngine(db, t, 'mac');
    db.create('resources', { kind: 'file', title: 'Lab report', original_name: 'lab.pdf', stored_name: 'lab.pdf', mime: 'application/pdf', size: 5 } as any);
    db.create('resources', { kind: 'file', title: 'Gone', original_name: 'gone.pdf', stored_name: 'gone.pdf', mime: 'application/pdf', size: 3 } as any);
    const files: Record<string, Uint8Array> = { 'lab.pdf': new Uint8Array([1, 2, 3, 4, 5]) };
    return { db, t, e, read: async (n: string) => files[n] ?? null };
  };
  it('a file missing on the device and a refused upload are reported, never silently skipped', async () => {
    const { t, e, read } = await setup();
    t.fail = 'new row violates row-level security policy';
    const r = await e.uploadFiles('u1', read);
    expect(r.uploaded).toBe(0);
    expect(e.fileState.status).toBe('failed');
    expect(e.fileState.failed.map((f) => f.name).sort()).toEqual(['gone.pdf', 'lab.pdf']);
    expect(e.fileState.failed.find((f) => f.name === 'gone.pdf')!.reason).toMatch(/missing on this device/);
    expect(e.fileState.failed.find((f) => f.name === 'lab.pdf')!.reason).toMatch(/full/);
    const v = await e.verifyFiles('u1', read);
    expect(v).toMatchObject({ checked: true, total: 2, present: 0 });
    expect(v.missing.sort()).toEqual(['gone.pdf', 'lab.pdf']);
  });
  it('after a successful retry, Verify cloud copy finds the uploaded file (and still flags the missing one)', async () => {
    const { t, e, read } = await setup();
    t.fail = 'Failed to fetch';
    await e.uploadFiles('u1', read);
    t.fail = '';
    await e.uploadFiles('u1', read);
    expect(e.fileState).toMatchObject({ status: 'failed', uploaded: 1 });
    const v = await e.verifyFiles('u1', read);
    expect(v).toMatchObject({ present: 1, missing: ['gone.pdf'] });
  });
});

describe.skipIf(!pgAvailable)('first device connect with default settings (real cloud schema, PostgreSQL 16)', () => {
  beforeAll(async () => {
    server = await startPostgres();
    const admin = new pg.Client(server.conn);
    await admin.connect();
    await admin.query(SHIM);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) await admin.query(fs.readFileSync(path.join(dir, f), 'utf8'));
    await admin.query('select private.set_invitations_required(false)');
    await admin.query(`insert into auth.users(id,email,email_confirmed_at) values ($1,'ana@example.test',now())`, [ANA]);
    await admin.end();
  }, 60000);
  afterAll(async () => {
    for (const c of clients) await c.end().catch(() => {});
    await server?.stop();
  });

  it('a new device’s untouched defaults never conflict with — or override — the account’s settings', async () => {
    const mac = await device(ANA, 'mac');
    mac.db.setSettings({ timezone: 'Europe/Madrid', profile: { name: 'Ana' } } as any);
    await mac.sync.linkAndUpload(ANA);
    const iphone = await device(ANA, 'iphone');
    iphone.db.setSettings({ locale: iphone.db.getSettings().locale } as any); // a pending, still-default settings save
    iphone.db.setMeta('linked_user_id', ANA);
    const st = await iphone.sync.syncNow();
    expect(st.status).toBe('synced');
    expect(iphone.db.conflicts()).toEqual([]);
    expect(iphone.db.getSettings().timezone).toBe('Europe/Madrid');
    expect((iphone.db.getSettings() as any).profile.name).toBe('Ana');
    // And the Mac keeps its own choices after the iPhone's upload.
    await mac.sync.syncNow();
    expect(mac.db.getSettings().timezone).toBe('Europe/Madrid');
    expect(mac.db.conflicts()).toEqual([]);
  });

  it('changes are sent with the app build, so an older app cannot overwrite them later', async () => {
    const c = clients[0];
    const builds = (await c.query(`select distinct client_build from sync_records`)).rows.map((r) => r.client_build);
    expect(builds).toEqual([20202]);
  });
});
