import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { startPostgres, userClient, pgAvailable } from './helpers/pg';
import { PgTransport } from './helpers/pg-transport';
import { loadSql } from '../electron/db';
import { AppDatabase, SCHEMA_VERSION } from '../shared/db-core';
import { SyncEngine } from '../shared/sync';

const dir = path.join(__dirname, '../supabase/migrations');
const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');
const V2 = read('20261203000000_myp_student_hub_v2.sql');
const QUOTA = read('20261204000000_quotas.sql');
const V221 = read('20261208000000_v221_hardening.sql');
const VERIFY = fs.readFileSync(path.join(__dirname, '../supabase/verify-cloud.sql'), 'utf8');
const SHIM = fs.readFileSync(path.join(__dirname, '../supabase/test/supabase-shim.sql'), 'utf8');
const ANA = '11111111-1111-1111-1111-111111111111';
const BEN = '22222222-2222-2222-2222-222222222222';
const CARL = '33333333-3333-3333-3333-333333333333';
let server: Awaited<ReturnType<typeof startPostgres>>;
let admin: pg.Client, ana: pg.Client, ben: pg.Client, anon: pg.Client;
const push = (c: pg.Client, changes: any[]) => c.query('select public.sync_push($1::jsonb) r', [JSON.stringify(changes)]).then((r) => r.rows[0].r);
const rec = (id: string, schema: number, extra: Record<string, unknown> = {}, base_rev = 0) => ({ tbl: 'assessments', id, data: { title: id, ...extra }, base_rev, device_id: 'mac', schema_version: schema });
const revOf = async (c: pg.Client, id: string) => Number((await c.query('select rev from sync_records where id = $1', [id])).rows[0].rev);

describe.skipIf(!pgAvailable)('2.2.1 cloud hardening on real PostgreSQL 16 (grants written out, no automatic grants)', () => {
  beforeAll(async () => {
    server = await startPostgres();
    admin = new pg.Client(server.conn);
    await admin.connect();
    await admin.query(SHIM);
    await admin.query(V2);
    await admin.query(QUOTA);
    await admin.query(`insert into auth.users(id,email) values ($1,'ana@example.test'),($2,'ben@example.test'),($3,'carl@example.test')`, [ANA, BEN, CARL]);
    ana = await userClient(server.conn, ANA);
    ben = await userClient(server.conn, BEN);
    anon = await userClient(server.conn, null);
    // Data written by 2.2.0 BEFORE the hardening migration is kept and still editable.
    await push(ana, [rec('before', 6)]);
    await admin.query(V221);
    await admin.query(V221); // re-runnable
  }, 60000);
  afterAll(async () => {
    for (const c of [admin, ana, ben, anon]) await c?.end().catch(() => {});
    await server?.stop();
  });

  it('the read-only verification script passes every 2.2.1 check on a 2.2.1 project and reports the 2.2.2 migration as not yet run', async () => {
    const rows = (await admin.query(VERIFY)).rows;
    expect(rows.length).toBeGreaterThan(30);
    // The full pass on a fully migrated project is asserted in tests/cloud-v222.test.ts.
    const bad = rows.filter((r) => !r.ok);
    expect(bad.length).toBeGreaterThan(0);
    for (const r of bad) expect(r.detail === 'missing — run the 2.2.2 migration' || r.item.startsWith('students cannot hard-delete')).toBe(true);
  });

  it('the verification script reports a project that has not run the 2.2.1 migration instead of failing', async () => {
    const s2 = await startPostgres();
    const a2 = new pg.Client(s2.conn);
    await a2.connect();
    try {
      await a2.query(SHIM);
      await a2.query(V2);
      await a2.query(QUOTA);
      const rows = (await a2.query(VERIFY)).rows;
      const bad = rows.filter((r) => !r.ok).map((r) => r.item);
      expect(bad).toContain('RLS enabled and forced: app_config');
      expect(bad).toContain('trigger sync_records_version_guard');
      expect(rows.find((r) => r.item === 'RLS enabled and forced: sync_records').ok).toBe(true);
    } finally {
      await a2.end();
      await s2.stop();
    }
  }, 60000);

  it('existing rows are untouched by the migration and stay editable by the same version', async () => {
    const r = (await ana.query(`select data, schema_version from sync_records where id = 'before'`)).rows[0];
    expect([r.data.title, r.schema_version]).toEqual(['before', 6]);
    expect((await push(ana, [rec('before', 6, { title: 'edited' }, await revOf(ana, 'before'))]))[0].status).toBe('ok');
  });

  it('an older app cannot overwrite or delete a record written by a newer app (through sync_push)', async () => {
    expect((await push(ana, [rec('n1', 7, { effort: 4 })]))[0].status).toBe('ok');
    const rev = await revOf(ana, 'n1');
    // 2.2.0 (schema 6) edits the same record: the whole batch is refused and nothing changes.
    await expect(push(ana, [rec('other', 6), rec('n1', 6, { title: 'old app edit' }, rev)])).rejects.toThrow(/UPDATE_REQUIRED/);
    await expect(push(ana, [{ tbl: 'assessments', id: 'n1', data: null, deleted: true, base_rev: rev, device_id: 'old-mac', schema_version: 6 }])).rejects.toThrow(/UPDATE_REQUIRED/);
    await expect(push(ana, [{ ...rec('n1', 6, {}, rev), force: true }])).rejects.toThrow(/UPDATE_REQUIRED/);
    const row = (await ana.query(`select data, deleted, schema_version from sync_records where id = 'n1'`)).rows[0];
    expect([row.data.effort, row.deleted, row.schema_version]).toEqual([4, false, 7]);
    expect((await ana.query(`select 1 from sync_records where id = 'other'`)).rows).toHaveLength(0);
    // The same or a newer app keeps working.
    expect((await push(ana, [rec('n1', 7, { effort: 3.8 }, rev)]))[0].status).toBe('ok');
  });

  it('…and not through direct table writes either', async () => {
    await expect(ana.query(`update sync_records set data = '{"title":"x"}', schema_version = 5 where id = 'n1'`)).rejects.toThrow(/UPDATE_REQUIRED/);
    // Clients sending no version count as the oldest format (3).
    await expect(ana.query(`update sync_records set data = '{"title":"x"}', schema_version = default where id = 'n1'`)).rejects.toThrow(/UPDATE_REQUIRED/);
    expect((await ana.query(`select data from sync_records where id = 'n1'`)).rows[0].data.effort).toBe(3.8);
  });

  it('the owner can require a minimum app version for every write; students can read but not change it', async () => {
    expect((await anon.query(`select value from app_config where key = 'min_client_schema'`)).rows[0].value).toBe(3);
    expect((await ana.query('select public.sync_requirements() r')).rows[0].r).toEqual({ min_client_schema: 3, protocol: 1 });
    await expect(ana.query(`update app_config set value = '1'`)).rejects.toThrow(/permission denied/);
    await expect(anon.query(`insert into app_config values ('x', '1')`)).rejects.toThrow(/permission denied/);
    await expect(anon.query('select public.sync_requirements()')).rejects.toThrow(/permission denied/);
    await admin.query(`update app_config set value = '7' where key = 'min_client_schema'`);
    try {
      await expect(push(ben, [rec('b-old', 6)])).rejects.toThrow(/UPDATE_REQUIRED.*minimum 7/);
      expect((await push(ben, [rec('b-new', 7)]))[0].status).toBe('ok');
    } finally {
      await admin.query(`update app_config set value = '3' where key = 'min_client_schema'`);
    }
  });

  it('the attachment-allowance check only answers for the signed-in account', async () => {
    expect((await ana.query('select public.storage_allows_upload($1) r', [ANA])).rows[0].r).toBe(true);
    expect((await ana.query('select public.storage_allows_upload($1) r', [BEN])).rows[0].r).toBe(false);
    await expect(anon.query('select public.storage_allows_upload($1)', [ANA])).rejects.toThrow(/permission denied/);
  });

  it('two accounts stay isolated after the migration (rows, counts, usage, devices)', async () => {
    expect((await ben.query('select id from sync_records')).rows.map((r) => r.id)).toEqual(['b-new']);
    expect(Object.keys((await ben.query('select public.sync_counts() c')).rows[0].c)).toEqual(['assessments']);
    expect((await ben.query('select public.sync_counts() c')).rows[0].c.assessments).toBe(1);
    expect((await ben.query('select * from sync_records where user_id = $1', [ANA])).rows).toHaveLength(0);
    expect((await ben.query(`update sync_records set data = '{}' where user_id = $1`, [ANA])).rowCount).toBe(0);
    expect((await ben.query('select user_id from account_usage_totals')).rows.every((r) => r.user_id === BEN)).toBe(true);
    await ana.query(`insert into devices(device_id, name, platform) values ('ana-mac', 'Ana Mac', 'macos')`);
    expect((await ben.query('select * from devices')).rows).toHaveLength(0);
  });

  it('the sync engine reports "update required", keeps its changes queued and overwrites nothing', async () => {
    const SQL = await loadSql();
    const db = await AppDatabase.fromBytes(SQL, null, { save: () => {} });
    const carl = await userClient(server.conn, CARL);
    const t = new PgTransport(carl, CARL);
    const eng = new SyncEngine(db, t, 'carl-old-mac');
    db.setMeta('linked_user_id', CARL);
    const subj = db.create('subjects', { name: 'Physics' } as any) as any;
    const a = db.create('assessments', { subject_id: subj.id, title: 'Optics', date: '2026-12-01', classification: 'summative', levels: { A: 6, B: 6, C: 5, D: 6 } } as any) as any;
    expect((await eng.syncNow()).status).toBe('synced');
    // A newer device (format SCHEMA_VERSION + 1) edits the same assessment.
    const rev = (await carl.query('select rev from sync_records where id = $1', [a.id])).rows[0].rev;
    await push(carl, [{ tbl: 'assessments', id: a.id, data: { ...a, title: 'Optics (newer app)' }, base_rev: rev, device_id: 'carl-new-mac', schema_version: SCHEMA_VERSION + 1 }]);
    // This (older) device edits it too before it has pulled.
    db.update('assessments', a.id, { title: 'Optics (older app)' } as any);
    // 1) The cloud reports a conflict (it does not write), and the older app stops at the newer record format.
    let st = await eng.syncNow();
    expect(st.status).toBe('update_required');
    expect((db.get('assessments', a.id) as any).title).toBe('Optics (older app)'); // local edit kept
    expect(db.conflicts()).toHaveLength(1); // both versions kept for the student to choose after updating
    // 2) Even if the student forces "keep mine" on the older app, the cloud refuses to overwrite the newer record.
    db.resolveConflict(db.conflicts()[0].id, 'local');
    st = await eng.syncNow();
    expect(st.status).toBe('update_required');
    expect(st.message).toMatch(/Update this app/);
    expect(db.outboxCount()).toBeGreaterThan(0); // kept for after the update
    expect((db.get('assessments', a.id) as any).title).toBe('Optics (older app)');
    expect((await carl.query('select data from sync_records where id = $1', [a.id])).rows[0].data.title).toBe('Optics (newer app)');
    await carl.end();
  });
});
