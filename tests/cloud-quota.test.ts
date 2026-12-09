import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { startPostgres, userClient, pgAvailable } from './helpers/pg';
import { PgTransport } from './helpers/pg-transport';
import { loadSql } from '../electron/db';
import { AppDatabase } from '../shared/db-core';
import { SyncEngine } from '../shared/sync';

const dir = path.join(__dirname, '../supabase/migrations');
const V2 = fs.readFileSync(path.join(dir, '20261203000000_myp_student_hub_v2.sql'), 'utf8');
const QUOTA = fs.readFileSync(path.join(dir, '20261204000000_quotas.sql'), 'utf8');
const SHIM = fs.readFileSync(path.join(__dirname, '../supabase/test/supabase-shim.sql'), 'utf8');
const ANA = '11111111-1111-1111-1111-111111111111';
const BEN = '22222222-2222-2222-2222-222222222222';
let server: Awaited<ReturnType<typeof startPostgres>>;
let admin: pg.Client, ana: pg.Client, ben: pg.Client;
let transportClient: pg.Client;
const push = (c: pg.Client, changes: any[]) => c.query('select public.sync_push($1::jsonb) r', [JSON.stringify(changes)]).then((r) => r.rows[0].r);
const rec = (id: string, extra = {}) => ({ tbl: 'tasks', id, data: { title: id, ...extra }, base_rev: 0, device_id: 'mac' });

describe.skipIf(!pgAvailable)('per-account cloud limits (fair use on one free project)', () => {
  beforeAll(async () => {
    server = await startPostgres();
    admin = new pg.Client(server.conn);
    await admin.connect();
    await admin.query(SHIM);
    await admin.query(V2);
    await admin.query(`insert into auth.users(id) values ($1),($2)`, [ANA, BEN]);
    ana = await userClient(server.conn, ANA);
    ben = await userClient(server.conn, BEN);
    // Data that existed BEFORE the 2.0.1 migration must be counted (backfill) and kept.
    await push(ana, [rec('old1'), rec('old2')]);
    await admin.query(QUOTA);
    await admin.query(QUOTA); // re-runnable
  }, 60000);
  afterAll(async () => {
    for (const c of [transportClient, admin, ana, ben]) await c?.end().catch(() => {});
    await server?.stop();
  });

  it('backfills usage for existing data and reports defaults sized for ~30 students on the free plan', async () => {
    const u = (await ana.query('select public.account_usage() u')).rows[0].u;
    expect(u.records).toBe(2);
    expect(u.bytes).toBeGreaterThan(0);
    expect(u.max_records).toBe(30000);
    expect(u.max_bytes * 30).toBeLessThan(500 * 1024 * 1024);
    expect(u.max_file_bytes * 30).toBeLessThan(1024 * 1024 * 1024);
  });

  it('students cannot change their own limits or totals', async () => {
    await expect(ana.query(`insert into account_limits values ($1, 999999, 999999999, 999999999)`, [ANA])).rejects.toThrow(/permission denied/);
    await expect(ana.query(`update account_usage_totals set records = 0`)).rejects.toThrow(/permission denied/);
    await expect(ana.query(`select public.account_quota($1)`, [ANA])).rejects.toThrow(/permission denied/);
    expect((await ben.query('select * from account_usage_totals')).rows.every((r) => r.user_id === BEN)).toBe(true);
  });

  it('a full account blocks only new data: nothing is deleted, edits and deletes still work, other students are unaffected', async () => {
    await admin.query(`insert into account_limits values ($1, 4, 100000, 1000) on conflict (user_id) do update set max_records = 4`, [ANA]);
    expect((await push(ana, [rec('n3'), rec('n4')]))[1].status).toBe('ok');
    await expect(push(ana, [rec('n5')])).rejects.toThrow(/QUOTA_EXCEEDED/);
    // The failed batch is rolled back as a whole; existing rows are untouched.
    expect((await ana.query('select id from sync_records order by id')).rows.map((r) => r.id)).toEqual(['n3', 'n4', 'old1', 'old2']);
    // Editing in place (no growth) still works.
    const cur = (await ana.query(`select rev from sync_records where id='old1'`)).rows[0].rev;
    expect((await push(ana, [{ ...rec('old1', { title: 'x' }), base_rev: cur }]))[0].status).toBe('ok');
    // Deleting frees space, then a new record fits again.
    await push(ana, [{ tbl: 'tasks', id: 'old2', data: null, deleted: true, base_rev: 999999, device_id: 'mac' }]);
    expect((await push(ana, [rec('n5')]))[0].status).toBe('ok');
    // Ben is not affected by Ana's limit.
    expect((await push(ben, [rec('b1'), rec('b2'), rec('b3'), rec('b4'), rec('b5')]))[4].status).toBe('ok');
  });

  it('byte allowance is enforced too', async () => {
    await admin.query(`update account_limits set max_records = 1000, max_bytes = 2000 where user_id = $1`, [ANA]);
    await expect(push(ana, [rec('big', { body: 'x'.repeat(5000) })])).rejects.toThrow(/QUOTA_EXCEEDED/);
  });

  it('attachment uploads stop at the file allowance (existing files stay)', async () => {
    await ana.query(`insert into storage.objects(bucket_id,name,owner,metadata) values ('attachments', $1, $2, '{"size": 1500}')`, [`${ANA}/a.pdf`, ANA]);
    await expect(ana.query(`insert into storage.objects(bucket_id,name,owner,metadata) values ('attachments', $1, $2, '{"size": 10}')`, [`${ANA}/b.pdf`, ANA])).rejects.toThrow(/row-level security/);
    expect((await ana.query('select name from storage.objects')).rows).toHaveLength(1);
    const u = (await ana.query('select public.account_usage() u')).rows[0].u;
    expect(u.files).toBe(1);
    expect(u.file_bytes).toBe(1500);
  });

  it('the app keeps everything locally and reports a clear status when the cloud is full', async () => {
    await admin.query(`update account_limits set max_records = 1000, max_bytes = 100000 where user_id = $1`, [ANA]);
    const SQL = await loadSql();
    const db = await AppDatabase.fromBytes(SQL, null, { save: () => {} });
    transportClient = await userClient(server.conn, ANA);
    const t = new PgTransport(transportClient, ANA);
    const eng = new SyncEngine(db, t, 'mac2');
    await eng.linkAndUpload(ANA);
    db.setSettings({ sync: { enabled: true, linked_user_id: ANA } });
    await admin.query(`update account_limits set max_records = 1 where user_id = $1`, [ANA]);
    const subj = db.create('subjects', { name: 'Physics' } as any);
    const st = await eng.syncNow();
    expect(st.status).toBe('quota');
    expect(st.message).toMatch(/nothing was deleted/);
    expect(db.get('subjects', subj.id)).toBeTruthy();
    expect(db.outboxCount()).toBeGreaterThan(0);
  });
});
