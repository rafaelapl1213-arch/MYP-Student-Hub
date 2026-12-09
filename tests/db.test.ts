import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppDatabase } from '../electron/db';
import { validateBackup, toCsv } from '../shared/backup';

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myp-db-'));
  file = path.join(dir, 'myp.sqlite');
});

describe('database', () => {
  it('creates, reads, updates and deletes assignments and persists across reopen', async () => {
    const db = await AppDatabase.open(file);
    const s = db.create('subjects', { name: 'Chemistry', color: '#059669' });
    const a = db.create('assignments', { title: 'Lab report', subject_id: s.id, due_date: '2026-12-01', subtasks: [{ id: 'x', title: 'Method', done: false }] });
    expect(a.status).toBe('todo');
    db.update('assignments', a.id, { status: 'done', subtasks: [{ id: 'x', title: 'Method', done: true }] });
    db.close();

    const db2 = await AppDatabase.open(file);
    const back = db2.get('assignments', a.id) as any;
    expect(back.status).toBe('done');
    expect(back.subtasks[0].done).toBe(true);
    expect(db2.list('assignments', { where: { subject_id: s.id } })).toHaveLength(1);
    db2.remove('assignments', a.id);
    expect(db2.get('assignments', a.id)).toBeNull();
    db2.close();
    expect((await AppDatabase.open(file)).list('assignments')).toHaveLength(0);
  });

  it('validates input and rejects unknown tables/columns (no SQL injection through identifiers)', async () => {
    const db = await AppDatabase.open(file);
    expect(() => db.create('assignments', { title: '' })).toThrow(/title/);
    expect(() => db.create('assignments', { title: 'x', due_date: '12/01/2026' })).toThrow(/YYYY-MM-DD/);
    expect(() => db.create('assessments', { title: 'x', subject_id: 's', date: '2026-01-01', levels: { A: 9, B: null, C: null, D: null } })).toThrow();
    expect(() => db.list('sqlite_master')).toThrow(/Unknown table/);
    expect(() => db.list('assignments', { where: { 'title" OR 1=1 --': 'x' } })).toThrow(/Unknown column/);
    expect(db.list('assignments', { where: { title: "x' OR '1'='1" } })).toHaveLength(0);
  });

  it('cascades subject deletion safely', async () => {
    const db = await AppDatabase.open(file);
    const s = db.create('subjects', { name: 'Physics' });
    db.create('assessments', { title: 'Test', subject_id: s.id, date: '2026-01-01' });
    const a = db.create('assignments', { title: 'HW', subject_id: s.id });
    expect(db.impact('subjects', s.id)).toMatchObject({ assessments: 1, assignments: 1 });
    db.remove('subjects', s.id);
    expect(db.list('assessments')).toHaveLength(0);
    expect((db.get('assignments', a.id) as any).subject_id).toBeNull();
  });

  it('stores settings with validation and deep merge', async () => {
    const db = await AppDatabase.open(file);
    db.setSettings({ profile: { name: 'Ana' }, notifications: { quiet_start: '21:00' } });
    const s = db.getSettings();
    expect(s.profile.name).toBe('Ana');
    expect(s.profile.grade_level).toBe('Grade 10');
    expect(s.notifications.quiet_start).toBe('21:00');
    expect(() => db.setSettings({ notifications: { quiet_start: 'late' } })).toThrow();
    expect(() => db.setSettings({ ai: { host: 'http://evil.example.com:80' } })).toThrow();
  });

  it('backs up, validates, restores (replace) and merges', async () => {
    const db = await AppDatabase.open(file);
    const s = db.create('subjects', { name: 'History' });
    db.create('notes', { title: 'WW1 causes', subject_id: s.id, content: '# MAIN' });
    const backup = JSON.parse(JSON.stringify(db.exportAll()));
    expect(validateBackup(backup).ok).toBe(true);

    db.create('notes', { title: 'After backup' });
    expect(db.list('notes')).toHaveLength(2);
    db.restoreReplace(backup);
    expect(db.list('notes').map((n: any) => n.title)).toEqual(['WW1 causes']);

    const tampered = JSON.parse(JSON.stringify(backup));
    tampered.data.notes[0].title = 'edited';
    expect(validateBackup(tampered).ok).toBe(false);
    expect(() => db.restoreReplace(tampered)).toThrow(/Checksum/);
    expect(validateBackup({ app: 'other' }).ok).toBe(false);

    db.create('notes', { title: 'Local only' });
    const r = db.restoreMerge(backup);
    expect(r.added).toBe(0);
    expect(r.keptLocal).toBeGreaterThan(0);
    expect(db.list('notes')).toHaveLength(2);
  });

  it('recovers from a corrupted database file using the previous launch copy', async () => {
    const db = await AppDatabase.open(file);
    db.create('subjects', { name: 'Biology' });
    db.close();
    await AppDatabase.open(file).then((d) => d.close()); // creates .prev with Biology
    fs.writeFileSync(file, 'garbage, not sqlite');
    const db3 = await AppDatabase.open(file);
    expect(db3.recovered).not.toBeNull();
    expect(db3.list('subjects').map((x: any) => x.name)).toEqual(['Biology']);
  });

  it('records reminder log entries for de-duplication', async () => {
    const db = await AppDatabase.open(file);
    db.logReminders([{ key: 'k1', status: 'fired' }, { key: 'k2', status: 'snoozed', snooze_until: 123 }]);
    const log = db.reminderLog(0);
    expect(log.get('k1')?.status).toBe('fired');
    expect(log.get('k2')?.snooze_until).toBe(123);
  });
});

describe('csv', () => {
  it('quotes and neutralises formulas', () => {
    const csv = toCsv([{ a: 'x,y', b: '=SUM(A1)', c: -5, d: 'he said "hi"' }]);
    expect(csv).toBe('a,b,c,d\r\n"x,y",\'=SUM(A1),-5,"he said ""hi"""\r\n');
  });
});
