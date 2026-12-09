import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { startPostgres, userClient, pgAvailable } from './helpers/pg';

const MIGRATION = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000000_myp_student_hub_v2.sql'), 'utf8');
const SHIM = fs.readFileSync(path.join(__dirname, '../supabase/test/supabase-shim.sql'), 'utf8');
const ANA = '11111111-1111-1111-1111-111111111111';
const BEN = '22222222-2222-2222-2222-222222222222';
let server: Awaited<ReturnType<typeof startPostgres>>;
let ana: pg.Client, ben: pg.Client, anon: pg.Client;

describe.skipIf(!pgAvailable)('cloud schema on real PostgreSQL 16: Row Level Security & sync functions', () => {
  beforeAll(async () => {
    server = await startPostgres();
    const admin = new pg.Client(server.conn);
    await admin.connect();
    await admin.query(SHIM);
    await admin.query(MIGRATION);
    await admin.query(MIGRATION); // migration is re-runnable
    await admin.query(`insert into auth.users(id,email) values ($1,'ana@example.test'),($2,'ben@example.test')`, [ANA, BEN]);
    await admin.end();
    ana = await userClient(server.conn, ANA);
    ben = await userClient(server.conn, BEN);
    anon = await userClient(server.conn, null);
  }, 60000);
  afterAll(async () => {
    for (const c of [ana, ben, anon]) await c?.end().catch(() => {});
    await server?.stop();
  });

  const push = (c: pg.Client, changes: any[]) => c.query('select public.sync_push($1::jsonb) r', [JSON.stringify(changes)]).then((r) => r.rows[0].r);

  it('users can write and read only their own records', async () => {
    const r = await push(ana, [{ tbl: 'assessments', id: 'a1', data: { title: 'Ana physics test', levels: { A: 7 } }, base_rev: 0, device_id: 'mac' }]);
    expect(r[0].status).toBe('ok');
    await push(ben, [{ tbl: 'assessments', id: 'a1', data: { title: 'Ben test' }, base_rev: 0, device_id: 'iphone' }]);
    const anaRows = (await ana.query('select tbl,id,data from sync_records')).rows;
    expect(anaRows).toHaveLength(1);
    expect(anaRows[0].data.title).toBe('Ana physics test');
    const benRows = (await ben.query('select data from sync_records')).rows;
    expect(benRows.map((x) => x.data.title)).toEqual(['Ben test']);
  });

  it('client-side tampering cannot reach another user’s data', async () => {
    // Even filtering explicitly by Ana's id returns nothing for Ben.
    expect((await ben.query('select * from sync_records where user_id = $1', [ANA])).rows).toHaveLength(0);
    // Ben cannot update or delete Ana's rows (RLS silently matches 0 rows).
    expect((await ben.query(`update sync_records set data = '{"title":"hacked"}' where user_id = $1`, [ANA])).rowCount).toBe(0);
    expect((await ben.query('delete from sync_records where user_id = $1', [ANA])).rowCount).toBe(0);
    // Ben cannot insert a row owned by Ana.
    await expect(ben.query(`insert into sync_records(user_id,tbl,id,data) values ($1,'grades','x','{}')`, [ANA])).rejects.toThrow();
    // Ben cannot move his row to Ana.
    await expect(ben.query('update sync_records set user_id = $1', [ANA])).rejects.toThrow();
    expect((await ana.query('select data from sync_records')).rows[0].data.title).toBe('Ana physics test');
  });

  it('anonymous (not signed in) users get nothing and cannot call the sync functions', async () => {
    await expect(anon.query('select * from sync_records')).rejects.toThrow(/permission denied/);
    await expect(anon.query(`select public.sync_push('[]')`)).rejects.toThrow(/permission denied/);
    await expect(anon.query(`select * from devices`)).rejects.toThrow(/permission denied/);
  });

  it('push is conflict-aware and idempotent', async () => {
    const first = await push(ana, [{ tbl: 'notes', id: 'n1', data: { title: 'v1' }, base_rev: 0, device_id: 'mac' }]);
    const rev1 = first[0].rev;
    // Retrying the same write (lost response) is a no-op, not a conflict.
    expect((await push(ana, [{ tbl: 'notes', id: 'n1', data: { title: 'v1' }, base_rev: 0, device_id: 'mac' }]))[0].status).toBe('unchanged');
    // The iPhone edits based on rev1.
    const second = await push(ana, [{ tbl: 'notes', id: 'n1', data: { title: 'v2 from iphone' }, base_rev: rev1, device_id: 'iphone' }]);
    expect(second[0].status).toBe('ok');
    // The Mac, still on rev1, tries to overwrite → conflict with the newer server copy returned; nothing overwritten.
    const third = await push(ana, [{ tbl: 'notes', id: 'n1', data: { title: 'v2 from mac' }, base_rev: rev1, device_id: 'mac' }]);
    expect(third[0]).toMatchObject({ status: 'conflict', data: { title: 'v2 from iphone' } });
    expect((await ana.query(`select data from sync_records where id='n1'`)).rows[0].data.title).toBe('v2 from iphone');
    // Revisions are monotonic.
    expect(second[0].rev).toBeGreaterThan(rev1);
  });

  it('pull by revision, deletion markers and counts', async () => {
    const before = Number((await ana.query('select max(rev) m from sync_records')).rows[0].m);
    const cur = (await ana.query(`select rev from sync_records where id='n1'`)).rows[0].rev;
    await push(ana, [{ tbl: 'notes', id: 'n1', data: null, deleted: true, base_rev: cur, device_id: 'mac' }]);
    const changed = (await ana.query('select id, deleted from sync_records where rev > $1', [before])).rows;
    expect(changed).toEqual([{ id: 'n1', deleted: true }]);
    const counts = (await ana.query('select public.sync_counts() c')).rows[0].c;
    expect(counts).toEqual({ assessments: 1 });
  });

  it('rejects malformed input', async () => {
    await expect(push(ana, [{ tbl: 'Robert"); drop table x;--', id: 'x', data: {} }])).rejects.toThrow(/check constraint/);
    await expect(ana.query('select public.sync_push($1::jsonb)', [JSON.stringify({ not: 'an array' })])).rejects.toThrow(/array/);
  });

  it('devices, push reminders and private attachments are isolated per user', async () => {
    await ana.query(`insert into devices(device_id,name,platform) values ('mac','Ana’s MacBook','macos')`);
    expect((await ben.query('select * from devices')).rows).toHaveLength(0);
    await ana.query(`insert into push_reminders(key,fire_at,title) values ('k1', now(), 'Test due')`);
    expect((await ben.query('select * from push_reminders')).rows).toHaveLength(0);
    await ana.query(`insert into storage.objects(bucket_id,name,owner) values ('attachments', $1, $2)`, [`${ANA}/reports/s1.pdf`, ANA]);
    expect((await ana.query('select name from storage.objects')).rows).toHaveLength(1);
    expect((await ben.query('select name from storage.objects')).rows).toHaveLength(0);
    await expect(ben.query(`insert into storage.objects(bucket_id,name,owner) values ('attachments', $1, $2)`, [`${ANA}/evil.pdf`, BEN])).rejects.toThrow(/row-level security/);
    const bucket = (await ana.query(`select public from storage.buckets where id='attachments'`)).rows[0];
    expect(bucket.public).toBe(false);
  });

  it('account deletion removes only the caller’s data', async () => {
    await ben.query('select public.delete_my_account()');
    const admin = new pg.Client(server.conn);
    await admin.connect();
    const left = (await admin.query('select user_id, count(*)::int n from sync_records group by user_id')).rows;
    expect(left).toEqual([{ user_id: ANA, n: 2 }]);
    expect((await admin.query('select id from auth.users')).rows.map((r) => r.id)).toEqual([ANA]);
    await admin.end();
  });
});
