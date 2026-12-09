import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { weekLetterFor } from '../shared/timetable';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { startPostgres, userClient, pgAvailable } from './helpers/pg';
import { PgTransport } from './helpers/pg-transport';
import { loadSql } from '../electron/db';
import { AppDatabase } from '../shared/db-core';
import { SyncEngine } from '../shared/sync';
import { startYear, finishYear, inYear } from '../shared/years';
import * as Timer from '../shared/studytimer';

const MIGRATION = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000000_myp_student_hub_v2.sql'), 'utf8');
const QUOTA = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261204000000_quotas.sql'), 'utf8');
const SHIM = fs.readFileSync(path.join(__dirname, '../supabase/test/supabase-shim.sql'), 'utf8');
const ANA = '11111111-1111-1111-1111-111111111111';
const BEN = '22222222-2222-2222-2222-222222222222';
let server: Awaited<ReturnType<typeof startPostgres>>;
const clients: pg.Client[] = [];
const noStore = { save: () => {} };

async function device(uid: string, name: string, fromFixture = false) {
  const SQL = await loadSql();
  const bytes = fromFixture ? new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures/v1.0.0-populated.sqlite'))) : null;
  const db = await AppDatabase.fromBytes(SQL, bytes, noStore);
  const c = await userClient(server.conn, uid);
  clients.push(c);
  const t = new PgTransport(c, uid);
  return { db, t, sync: new SyncEngine(db, t, name) };
}

describe.skipIf(!pgAvailable)('two-device sync through the real cloud schema (PostgreSQL 16)', () => {
  let mac: Awaited<ReturnType<typeof device>>;
  let iphone: Awaited<ReturnType<typeof device>>;

  beforeAll(async () => {
    server = await startPostgres();
    const admin = new pg.Client(server.conn);
    await admin.connect();
    await admin.query(SHIM);
    await admin.query(MIGRATION);
    await admin.query(QUOTA);
    await admin.query(`insert into auth.users(id) values ($1),($2)`, [ANA, BEN]);
    await admin.end();
    mac = await device(ANA, 'mac', true);
    iphone = await device(ANA, 'iphone');
  }, 60000);
  afterAll(async () => {
    for (const c of clients) await c.end().catch(() => {});
    await server?.stop();
  });

  it('first-time link: preview, interrupted upload, retry without duplicates, verified counts', async () => {
    const pre = await mac.sync.linkPreview();
    expect(pre.remoteTotal).toBe(0);
    expect(pre.localTotal).toBeGreaterThan(30);
    mac.t.failAfter = 10; // the connection drops mid-upload
    await expect(mac.sync.linkAndUpload(ANA)).resolves.toBeDefined();
    const v = await mac.sync.linkAndUpload(ANA); // retry
    expect(v.ok).toBe(true);
    for (const r of v.rows) expect(r.cloud, r.table).toBe(r.local);
  });

  it('a new iPhone with no data downloads everything; the same records, same ids', async () => {
    await iphone.sync.adoptAccount(ANA);
    for (const t of ['subjects', 'assignments', 'assessments', 'notes', 'academic_years', 'flashcards']) expect(iphone.db.count(t), t).toBe(mac.db.count(t));
    expect((iphone.db.get('assessments', 'as-3') as any).assignment_id).toBe('asg-lab');
    expect(iphone.db.getSettings().profile.name).toBe('Test Student');
    expect(iphone.db.getSettings().active_year_id).toBe(mac.db.getSettings().active_year_id);
  });

  it('grade added on Mac appears on iPhone; assignment completed on iPhone appears on Mac; deletes propagate', async () => {
    const subj = (mac.db.list('subjects') as any[]).find((s) => s.name === 'Physics');
    mac.db.create('assessments', { id: 'g-new', subject_id: subj.id, title: 'Unit 5', date: '2026-12-03', classification: 'summative', levels: { A: 7, B: 6, C: null, D: null } });
    await mac.sync.syncNow();
    await iphone.sync.syncNow();
    expect((iphone.db.get('assessments', 'g-new') as any).levels).toEqual({ A: 7, B: 6, C: null, D: null });
    iphone.db.update('assignments', 'asg-hw', { status: 'done', completed_at: new Date().toISOString() });
    await iphone.sync.syncNow();
    await mac.sync.syncNow();
    expect((mac.db.get('assignments', 'asg-hw') as any).status).toBe('done');
    mac.db.remove('notes', 'n-1');
    await mac.sync.syncNow();
    await iphone.sync.syncNow();
    expect(iphone.db.get('notes', 'n-1')).toBeNull();
    expect(mac.sync.state.status).toBe('synced');
  });

  it('2.0.1 records sync: meeting fields, reminders, task type, grade-check status, Week A/B; a dated meeting stays on its date when the rotation changes', async () => {
    const year = mac.db.getSettings().active_year_id!;
    mac.db.create('events', { id: 'mtg-1', title: 'Anything I like', kind: 'meeting', start: '2026-12-11T12:10', end: '2026-12-11T12:25', notes: 'free text', agenda: '1. plan', participants: 'Lucía', meeting_link: 'https://meet.example.org/x', reminder_offsets: [30] });
    mac.db.create('reminders', { id: 'rem-1', title: 'Bring lab coat', at: '2026-12-11T07:15', repeat: 'weekdays' });
    mac.db.create('assignments', { id: 'task-1', title: 'Print notes', item_type: 'task' });
    const subj = (mac.db.list('subjects') as any[])[0];
    mac.db.create('grade_checks', { id: 'gc-1', subject_id: subj.id, status: 'confirmed', confirmed_grade: 7, teacher: 'Mr Ortiz', fingerprint: 'fp', snapshot: { total: 27 } });
    mac.db.update('academic_years', year, { schedule: { mode: 'ab', reference_monday: '2026-11-30', reference_week: 'A', holidays: 'continue', overrides: [] } });
    await mac.sync.syncNow();
    await iphone.sync.syncNow();
    expect(iphone.db.get('events', 'mtg-1')).toMatchObject({ kind: 'meeting', start: '2026-12-11T12:10', end: '2026-12-11T12:25', notes: 'free text', agenda: '1. plan', participants: 'Lucía', meeting_link: 'https://meet.example.org/x', reminder_offsets: [30], subject_id: null });
    expect(iphone.db.get('reminders', 'rem-1')).toMatchObject({ repeat: 'weekdays', at: '2026-12-11T07:15', status: 'active' });
    expect(iphone.db.get('assignments', 'task-1')).toMatchObject({ item_type: 'task' });
    expect(iphone.db.get('grade_checks', 'gc-1')).toMatchObject({ status: 'confirmed', confirmed_grade: 7, teacher: 'Mr Ortiz' });
    // Both devices compute the same school week from the synced rotation.
    const yMac = mac.db.get('academic_years', year) as any;
    const yPhone = iphone.db.get('academic_years', year) as any;
    expect(yPhone.schedule).toEqual(yMac.schedule);
    expect(weekLetterFor(yPhone.schedule, '2026-12-11', [])).toBe(weekLetterFor(yMac.schedule, '2026-12-11', []));
    // School swaps the rotation from that week: the meeting keeps its exact date and time on both devices.
    iphone.db.update('academic_years', year, { schedule: { ...yPhone.schedule, overrides: [{ week_start: '2026-12-07', week: 'A', scope: 'from' }] } });
    await iphone.sync.syncNow();
    await mac.sync.syncNow();
    expect(weekLetterFor((mac.db.get('academic_years', year) as any).schedule, '2026-12-11', [])).toBe('A');
    expect(mac.db.get('events', 'mtg-1')).toMatchObject({ start: '2026-12-11T12:10', end: '2026-12-11T12:25' });
  });

  it('offline changes are queued and sync on reconnect', async () => {
    iphone.t.online = false;
    iphone.db.create('events', { id: 'meet-1', title: 'PP supervisor meeting', kind: 'supervisor_meeting', start: '2026-12-09T13:00', end: '2026-12-09T13:30' });
    const s = await iphone.sync.syncNow();
    expect(s.status).toBe('offline');
    expect(s.pending).toBeGreaterThan(0);
    iphone.t.online = true;
    expect((await iphone.sync.syncNow()).status).toBe('synced');
    await mac.sync.syncNow();
    expect((mac.db.get('events', 'meet-1') as any).kind).toBe('supervisor_meeting');
  });

  it('simultaneous edits to a grade keep both versions until resolved; resolution propagates', async () => {
    mac.db.update('assessments', 'g-new', { levels: { A: 8, B: 6, C: null, D: null } });
    iphone.db.update('assessments', 'g-new', { levels: { A: 5, B: 6, C: null, D: null } });
    await mac.sync.syncNow();
    const s = await iphone.sync.syncNow();
    expect(s.status).toBe('conflict');
    expect((iphone.db.get('assessments', 'g-new') as any).levels.A).toBe(5); // local kept…
    const [c] = iphone.db.conflicts();
    expect((c.remote as any).levels.A).toBe(8); // …and the cloud version preserved
    iphone.db.resolveConflict(c.id, 'remote');
    await iphone.sync.syncNow();
    await mac.sync.syncNow();
    expect((mac.db.get('assessments', 'g-new') as any).levels.A).toBe(8);
    expect((iphone.db.get('assessments', 'g-new') as any).levels.A).toBe(8);
    expect(iphone.db.conflicts()).toHaveLength(0);
  });

  it('an old device cannot silently overwrite newer non-critical data (newest edit wins)', async () => {
    iphone.db.update('assignments', 'asg-essay', { title: 'Essay (old edit)' });
    await new Promise((r) => setTimeout(r, 15));
    mac.db.update('assignments', 'asg-essay', { title: 'Essay (newest edit)' });
    await mac.sync.syncNow();
    await iphone.sync.syncNow();
    await mac.sync.syncNow();
    expect((iphone.db.get('assignments', 'asg-essay') as any).title).toBe('Essay (newest edit)');
    expect((mac.db.get('assignments', 'asg-essay') as any).title).toBe('Essay (newest edit)');
  });

  it('a study session saved on both devices becomes one record; timer stop on one device wins', async () => {
    const run = Timer.start({ mode: 'stopwatch', subject_id: null }, Date.parse('2026-12-03T10:00:00Z'));
    mac.db.create('timers', { id: 'active', ...run });
    await mac.sync.syncNow();
    await iphone.sync.syncNow();
    const t = iphone.db.get('timers', 'active') as any;
    iphone.db.update('timers', 'active', Timer.finish(t, Date.parse('2026-12-03T10:40:00Z')));
    const sess = Timer.sessionFor(iphone.db.get('timers', 'active') as any, Date.parse('2026-12-03T10:40:00Z'))!;
    iphone.db.create('focus_logs', sess);
    const macSess = Timer.sessionFor({ ...(mac.db.get('timers', 'active') as any), status: 'finished', accumulated_ms: 40 * 60000 }, 0)!;
    mac.db.create('focus_logs', macSess); // the Mac also saves before syncing
    await iphone.sync.syncNow();
    await mac.sync.syncNow();
    await iphone.sync.syncNow();
    expect((mac.db.list('focus_logs') as any[]).filter((l) => l.timer_run_id === run.run_id)).toHaveLength(1);
    expect((mac.db.get('timers', 'active') as any).status).toBe('finished');
  });

  it('starting a new academic year on the Mac shows the same fresh workspace on the iPhone', async () => {
    const old = mac.db.getSettings().active_year_id!;
    finishYear(mac.db, old, 'verified-backup');
    const y = startYear(mac.db, { name: '2027–2028', start_date: '2027-08-01', end_date: '2028-06-30', grade_level: 'Grade 11', programme: 'ibdp', programme_year: 1, subjects: [{ name: 'Chemistry', level: 'HL' }] });
    await mac.sync.syncNow();
    await iphone.sync.syncNow();
    expect(iphone.db.getSettings().active_year_id).toBe(y.id);
    expect(inYear(iphone.db.list('subjects') as any[], y.id).map((s) => s.name)).toEqual(['Chemistry']);
    expect((iphone.db.get('academic_years', old) as any).status).toBe('archived');
    expect(() => iphone.db.update('assignments', 'asg-test', { title: 'x' })).toThrow(/read-only/);
  });

  it('account isolation: another user sees nothing, and a device linked to Ana refuses Ben’s session', async () => {
    const ben = await device(BEN, 'ben-phone');
    expect(await ben.t.counts()).toEqual({});
    await ben.sync.adoptAccount(BEN);
    expect(ben.db.count('assessments')).toBe(0);
    // Ana's Mac now presented with Ben's session (wrong account signed in):
    const wrong = new SyncEngine(mac.db, ben.t, 'mac');
    const before = await ben.t.counts();
    expect((await wrong.syncNow()).status).toBe('account_mismatch');
    expect(await ben.t.counts()).toEqual(before); // nothing uploaded
    await expect(wrong.linkAndUpload(BEN)).rejects.toThrow(/different account/);
  });

  it('refuses to apply data written by a newer app version', async () => {
    const admin = await userClient(server.conn, ANA);
    await admin.query(`select public.sync_push($1::jsonb)`, [JSON.stringify([{ tbl: 'notes', id: 'future', data: { title: 'x' }, base_rev: 0, device_id: 'v9', schema_version: 99 }])]);
    await admin.end();
    const s = await iphone.sync.syncNow();
    expect(s.status).toBe('update_required');
    expect(iphone.db.get('notes', 'future')).toBeNull();
  });
});
