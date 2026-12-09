import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { AppDatabase } from '../electron/db';
import { SCHEMA_VERSION } from '../shared/db-core';
import { settingsSchema } from '../shared/schema';
import { runAchievementSync, buildContext } from '../shared/achievements';
import { atlasState, novaState, studyIntervals, studyStats, ATLAS_STAGES } from '../shared/companions';
import { reportSemesterId } from '../shared/semesters';

// Written by the UNCHANGED 2.2.0 code (commit 21eb99b; generator: fixtures/v2.2.0-data/GENERATOR-2.2.0.ts.txt): the
// 2.1.0 fixture upgraded by 2.2.0, plus 2.2.0 data — ~32 h of study, a verified Semester 1 report (MYP 7 and 6, effort 3
// in both subjects), an examination season with an exam and lunch, an exam report linked to it, companion settings
// (nickname, a chosen 2.2.0 look, palettes, sounds on) and the 16 achievements 2.2.0 stored, including the three
// effort awards 2.2.0 wrongly derived from the GPA.
const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'v2.2.0-data');
let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'MYP Student Hub 2.2.0 ñ '));
  file = path.join(dir, 'myp-student-hub.sqlite');
  fs.copyFileSync(path.join(FIXTURE_DIR, 'myp-student-hub.sqlite'), file);
  fs.cpSync(path.join(FIXTURE_DIR, 'Resources'), path.join(dir, 'Resources'), { recursive: true });
});

async function rawDump(bytes: Uint8Array) {
  const SQL = await initSqlJs();
  const d = new SQL.Database(bytes);
  const tables = (d.exec(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)[0]?.values ?? []).map((r) => String(r[0]));
  const out: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const t of tables) {
    const r = d.exec(`SELECT * FROM "${t}"`)[0];
    out[t] = {};
    if (!r) continue;
    const key = r.columns.includes('id') ? 'id' : r.columns.includes('key') ? 'key' : r.columns[0];
    for (const row of r.values) {
      const obj = Object.fromEntries(r.columns.map((c, i) => [c, row[i]]));
      out[t][String(obj[key])] = obj;
    }
  }
  const version = Number(d.exec(`SELECT value FROM meta WHERE key='schema_version'`)[0].values[0][0]);
  d.close();
  return { tables: out, version };
}
const NOW = Date.parse('2026-12-08T12:00:00Z');
const TZ = 'Europe/Madrid';

describe('upgrade from 2.2.0 to 2.2.1 (schema 6, no schema change)', () => {
  it('the fixture really is a populated 2.2.0 database', async () => {
    const r = await rawDump(fs.readFileSync(file));
    expect(r.version).toBe(6);
    expect(Object.keys(r.tables.achievements)).toHaveLength(16);
    expect(Object.values(r.tables.achievements).map((a) => a.key)).toEqual(expect.arrayContaining(['effort_bronze', 'effort_silver', 'effort_gold', 'honor_roll']));
    const g = JSON.parse(String(r.tables.settings.app.value)).gamification;
    expect(g).toMatchObject({ atlas_name: 'Sparky', atlas_look: 3, nova_look: 2, atlas_palette: 'jade', nova_palette: 'azure', sounds: true });
    expect(g.atlas_best).toBeUndefined();
  });

  it('opening with 2.2.1 changes nothing on disk: same schema, every row and value byte-for-byte', async () => {
    const original = fs.readFileSync(file);
    const before = await rawDump(original);
    const db = await AppDatabase.open(file);
    expect(SCHEMA_VERSION).toBe(6);
    expect(db.schemaVersion).toBe(6);
    expect(db.migratedFrom ?? null).toBeNull();
    db.close();
    const after = await rawDump(fs.readFileSync(file));
    for (const [t, rows] of Object.entries(before.tables)) {
      if (t === 'meta') continue;
      expect(Object.keys(after.tables[t] ?? {}).sort(), `rows of ${t}`).toEqual(Object.keys(rows).sort());
      for (const [id, row] of Object.entries(rows)) for (const [c, v] of Object.entries(row)) expect(after.tables[t][id][c], `${t}.${id}.${c}`).toEqual(v);
    }
  });

  it('2.2.0 companion settings are kept as they were (nickname, look, palettes, sounds); the new keys start empty', async () => {
    const db = await AppDatabase.open(file);
    const g = db.getSettings().gamification as any;
    expect(g).toMatchObject({ atlas_name: 'Sparky', atlas_look: 3, nova_look: 2, atlas_palette: 'jade', nova_palette: 'azure', sounds: true, enabled: true });
    expect([g.atlas_best ?? null, g.atlas_form ?? null, g.nova_form ?? null, g.atlas_aura ?? null, g.nova_aura ?? null]).toEqual([null, null, null, null, null]);
    db.close();
  });

  it('Atlas is placed on the new 26-rank table from the same study time; Nova from verified grades only (effort never counts)', async () => {
    const db = await AppDatabase.open(file);
    const st = studyStats(studyIntervals(db.list('focus_logs') as any[], db.list('study_sessions') as any[], TZ), TZ, NOW);
    const hours = st.totalMinutes / 60;
    expect(hours).toBeGreaterThanOrEqual(30);
    expect(hours).toBeLessThan(40);
    const a = atlasState(st.totalMinutes);
    expect(a.stage.name).toBe(ATLAS_STAGES[3].name); // 30 h → Gold Ignivar
    expect(a.stage.rank).toBe('Gold');
    const s = db.getSettings();
    const ctx = buildContext({ reports: db.list('reports') as any, years: db.list('academic_years') as any, periods: db.list('academic_periods') as any, subjects: db.list('subjects') as any, assignments: db.list('assignments') as any, sessions: db.list('study_sessions') as any, logs: db.list('focus_logs') as any, exams: db.list('exams') as any }, { tz: TZ, now: NOW, table: s.grading?.myp_table ?? null });
    const periods = db.list('academic_periods') as any[];
    const nova = novaState(ctx.points, { activeSemesterId: null, semesterOf: (p) => reportSemesterId(p.report, periods), estimateAverage: null });
    expect(nova.latest!.report.title).toBe('Semester 1 report');
    expect(nova.latest!.average).toBeCloseTo(6.5, 5); // (7 + 6) / 2 — the effort grades (3, 3) are not part of it
    // The exam report never sets Nova (examination results are not semester results).
    expect(ctx.points.filter((p) => p.report.report_type === 'exam').every((p) => p.report.title !== nova.latest!.report.title)).toBe(true);
    db.close();
  });

  it('effort awards 2.2.0 derived from the GPA are corrected (kept, marked revoked); everything else stays, with original dates', async () => {
    const before = await rawDump(fs.readFileSync(file));
    const db = await AppDatabase.open(file);
    const res = runAchievementSync(db as any, NOW);
    expect(res.revoked.sort()).toEqual(['effort_bronze', 'effort_gold', 'effort_silver']);
    expect(res.restored).toEqual([]);
    const rows = db.list('achievements') as any[];
    expect(rows).toHaveLength(16); // nothing deleted
    for (const r of rows) {
      const old = before.tables.achievements[r.id];
      expect(old, r.key).toBeTruthy();
      expect(r.earned_on).toBe(old.earned_on);
      expect(!!r.revoked_at, r.key).toBe(r.key.startsWith('effort_'));
    }
    expect(rows.find((r) => r.key === 'honor_roll').revoked_at ?? null).toBeNull(); // 6.5 academic average ≥ 6.0
    // Running it again changes nothing (no repeated corrections, no new celebrations).
    expect(runAchievementSync(db as any, NOW + 3600000)).toEqual({ created: expect.any(Array), revoked: [], restored: [] });
    db.close();
  });

  it('settings written by 2.2.1 stay valid for a 2.2.0 device (2.2.0-known keys never exceed 2.2.0 limits)', async () => {
    const db = await AppDatabase.open(file);
    db.setSettings({ gamification: { atlas_best: 26, atlas_form: 26, nova_form: 11, atlas_aura: 'absolute', nova_aura: 'ascendant' } });
    const g = db.getSettings().gamification as any;
    expect(g.atlas_look).toBe(3);
    expect(g.nova_look).toBe(2);
    // The 2.2.0 limits for the keys it knows (atlas_look ≤ 12, nova_look ≤ 11) still hold, so 2.2.0's strict parse
    // of this settings object does not fall back to defaults.
    expect(g.atlas_look === null || (g.atlas_look >= 1 && g.atlas_look <= 12)).toBe(true);
    expect(g.nova_look === null || (g.nova_look >= 1 && g.nova_look <= 11)).toBe(true);
    expect(settingsSchema.safeParse(db.getSettings()).success).toBe(true);
    db.close();
  });
});
