import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppDatabase } from '../electron/db';
import { studyIntervals, studyStats, atlasState, novaStage, novaState, novaDates, dateReached, evolutionTier, isMajor, ATLAS_STAGES, NOVA_STAGES, RARITY_COLOR } from '../shared/companions';
import { AURAS, unlockedAuras, isAura } from '../shared/cosmetics';
import { settingsSchema } from '../shared/schema';
import { ACHIEVEMENTS, buildContext, evaluateAll, syncAchievements, celebrationGroup, runAchievementSync, achievementId, type AchData } from '../shared/achievements';
import { reportPoints } from '../shared/gpa';
import { reportSchema, academicYearSchema, focusLogSchema, studySessionSchema, assignmentSchema, subjectSchema } from '../shared/schema';
import { zonedToUtc } from '../shared/dates';

const TZ = 'Europe/Madrid';
const NOW = zonedToUtc('2026-12-07', '12:00', TZ);
const base = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
let n = 0;
const iso = (d: string, t: string) => new Date(zonedToUtc(d, t, TZ)).toISOString();
const log = (d: string, t: string, min: number, o: any = {}) => focusLogSchema.parse({ id: `l${++n}`, ...base, started_at: iso(d, t), ended_at: new Date(zonedToUtc(d, t, TZ) + min * 60000).toISOString(), focus_minutes: min, session_type: 'stopwatch', ...o });
const sess = (d: string, t: string, min: number, o: any = {}) => studySessionSchema.parse({ id: `s${++n}`, ...base, title: 'Study', start: `${d}T${t}`, end: `${d}T23:00`, status: 'completed', actual_minutes: min, ...o });
const Y1 = academicYearSchema.parse({ id: 'y1', ...base, name: '2025–2026', start_date: '2025-08-10', end_date: '2026-06-18', grade_level: 'Grade 9', status: 'archived' });
const Y2 = academicYearSchema.parse({ id: 'y2', ...base, name: '2026–2027', start_date: '2026-08-10', end_date: '2027-06-18', grade_level: 'Grade 10' });
const rep = (id: string, year: string, type: string, issue: string, grades: number[], { efforts, ...o }: any = {}) => reportSchema.parse({ id, ...base, academic_year_id: year, report_type: type, title: id, issue_date: issue, verified: true, entries: grades.map((g, i) => ({ id: `${id}-${i}`, subject_name: `S${i}`, myp_grade: g, effort: efforts?.[i] ?? null })), ...o });
const data = (o: Partial<AchData> = {}): AchData => ({ reports: [], years: [Y1, Y2], periods: [], subjects: [], assignments: [], sessions: [], logs: [], exams: [], ...o });
const ctx = (o: Partial<AchData> = {}) => buildContext(data(o), { tz: TZ, now: NOW });
const ev = (o: Partial<AchData>) => evaluateAll(ctx(o));
const earned = (o: Partial<AchData>) => [...ev(o)].filter(([, e]) => e.earned).map(([k]) => k);

describe('study time (Atlas)', () => {
  it('counts completed focus only: breaks, unfinished timers, cancelled/planned/missed sessions excluded', () => {
    const iv = studyIntervals([log('2026-12-01', '10:00', 30), log('2026-12-01', '10:30', 5, { kind: 'short_break' }), log('2026-12-01', '11:00', 20, { completed: false })],
      [sess('2026-12-02', '10:00', 40, { status: 'cancelled' }), sess('2026-12-02', '11:00', 40, { status: 'planned' }), sess('2026-12-02', '12:00', 40, { status: 'missed' })], TZ);
    expect(studyStats(iv, TZ, NOW).totalMinutes).toBe(30);
  });
  it('merges overlaps: a timer that also completed the planned session, and the same timer saved twice, count once', () => {
    const iv = studyIntervals([log('2026-12-01', '10:00', 60), log('2026-12-01', '10:00', 60)], [sess('2026-12-01', '10:30', 60)], TZ);
    const s = studyStats(iv, TZ, NOW);
    expect(s.totalMinutes).toBe(90);
    expect(s.manualMinutes).toBe(30); // only the part not covered by the timer is self-reported
  });
  it('manual logs count and are reported separately; week / month / semester windows', () => {
    const iv = studyIntervals([log('2026-12-07', '09:00', 45), log('2026-12-03', '09:00', 30, { session_type: 'manual' }), log('2026-11-20', '09:00', 60)], [], TZ);
    const s = studyStats(iv, TZ, NOW, { start_date: '2026-11-25', end_date: '2027-01-31' });
    expect([s.totalMinutes, s.manualMinutes, s.week, s.month, s.semester]).toEqual([135, 30, 45, 75, 75]);
  });
  it('every Atlas stage at its exact threshold (and one minute below)', () => {
    // The exact 2.2.1 table: hours → rank → name.
    expect(ATLAS_STAGES.map((x) => [x.at, x.rank, x.name])).toEqual([
      [0, 'Origin', 'Dragon Egg'], [10, 'Bronze', 'Emberling'], [20, 'Silver', 'Pyrix'], [30, 'Gold', 'Ignivar'], [40, 'Platinum', 'Vortex'],
      [50, 'Emerald', 'Venomfang'], [60, 'Sapphire', 'Azureon'], [75, 'Ruby', 'Inferion'], [90, 'Amethyst', 'Voidfang'], [100, 'Diamond', 'Crystarion'],
      [125, 'Obsidian', 'Nocturion'], [150, 'Mythic', 'Aetherion'], [175, 'Astral', 'Astravex'], [200, 'Celestial', 'Celestior'], [225, 'Stellar', 'Solaryx'],
      [250, 'Nebula', 'Nebulon'], [300, 'Galactic', 'Galaxion'], [350, 'Galactic Ascendant', 'Astral Sovereign'], [400, 'Cosmic', 'Cosmoryx'],
      [450, 'Cosmic Ascendant', 'Void Emperor'], [500, 'Universal', 'Universion'], [600, 'Divine', 'Divine Leviathan'], [700, 'Eternal', 'Eternion'],
      [800, 'Transcendent', 'Transcendent Draco'], [900, 'Infinity', 'Infinity Sovereign'], [1000, 'Absolute Ascension', 'Origin of Eternity'],
    ]);
    for (const st of ATLAS_STAGES) {
      expect(atlasState(st.at * 60).stage.name).toBe(st.name);
      if (st.at > 0) expect(atlasState(st.at * 60 - 1).stage.n).toBe(st.n - 1);
    }
    const a = atlasState(3 * 60);
    expect([a.stage.name, a.next!.name, a.toNextHours, a.progress]).toEqual(['Dragon Egg', 'Emberling', 7, 0.3]);
    expect(atlasState(1200 * 60).next).toBeNull();
  });
  it('dateReached gives the day the total crossed a threshold', () => {
    const s = studyStats(studyIntervals([log('2026-11-01', '10:00', 40), log('2026-11-05', '10:00', 40)], [], TZ), TZ, NOW);
    expect(dateReached(s, 60, TZ)).toBe('2026-11-05');
    expect(dateReached(s, 200, TZ)).toBeNull();
  });
});

describe('Nova (official average out of 7)', () => {
  it('every stage at its threshold, compared in hundredths', () => {
    expect(NOVA_STAGES.map((x) => [x.at, x.name])).toEqual([[0, 'Starborn Egg'], [3, 'Solaryx'], [3.5, 'Astralyth'], [4, 'Aetheris'], [4.5, 'Celestara'], [5, 'Crystallion'], [5.5, 'Nebularis'], [6, 'Andromedrix'], [6.25, 'Eternova'], [6.5, 'Galactic Sovereign'], [6.75, 'Celestial Ascendant']]);
    // Realistic: the final form never needs a perfect 7.
    expect(Math.max(...NOVA_STAGES.map((x) => x.at))).toBeLessThan(7);
    for (const st of NOVA_STAGES.slice(1)) { expect(novaStage(st.at).name).toBe(st.name); expect(novaStage(st.at - 0.01).n).toBe(st.n - 1); }
    expect(novaStage(2.99).name).toBe('Starborn Egg');
    expect(novaStage(6.7499999999).name).toBe('Celestial Ascendant'); // 6.75 in hundredths
  });
  it('only official semester/annual reports set the stage; interim and exam reports and estimates do not', () => {
    const reports = [rep('s1', 'y2', 'semester1', '2027-01-30', [6, 6, 5, 5]), rep('i2', 'y2', 'interim2', '2027-03-15', [7, 7, 7, 7]), rep('ex', 'y2', 'exam', '2027-02-01', [7, 7, 7, 7])];
    const pts = reportPoints(reports, [Y1, Y2], () => 1);
    const st = novaState(pts, { activeSemesterId: null, semesterOf: () => null, estimateAverage: 6.9 });
    expect(st.current!.name).toBe('Nebularis'); // 5.5 from Semester 1
    expect(st.preview!.name).toBe('Celestial Ascendant'); // preview only
    expect(st.highest!.name).toBe('Nebularis');
  });
  it('keeps the highest stage and shows "awaiting" when the new semester has no official result yet', () => {
    const pts = reportPoints([rep('a', 'y1', 'semester1', '2026-01-30', [7, 7, 6, 6]), rep('b', 'y1', 'semester2', '2026-06-15', [6, 5, 5, 5])], [Y1, Y2], () => 1);
    const st = novaState(pts, { activeSemesterId: 'sem-y2-1', semesterOf: (p) => p.report.id, estimateAverage: null });
    expect([st.current!.name, st.highest!.name, st.awaiting]).toEqual(['Crystallion', 'Galactic Sovereign', true]); // 5.25 now, 6.5 before
    // The date each form was first reached comes from the report that reached it (kept after a lower average).
    const d = novaDates(pts);
    expect([d.get(10), d.get(6), d.get(11)]).toEqual(['2026-01-30', '2026-01-30', undefined]);
  });
  it('an invalid (imported in error) or unverified report never sets a stage', () => {
    const pts = reportPoints([rep('a', 'y1', 'semester1', '2026-01-30', [7, 7, 7, 7], { invalid: true }), rep('b', 'y1', 'semester2', '2026-06-15', [7, 7, 7, 7], { verified: false })], [Y1, Y2], () => 1);
    expect(novaState(pts, { activeSemesterId: null, semesterOf: () => null, estimateAverage: null }).current).toBeNull();
  });
});

describe('achievements: thresholds', () => {
  it('has the required catalogue with full fields', () => {
    for (const a of ACHIEVEMENTS) expect(a.name && a.description && a.rank && a.requirement && a.icon && a.category).toBeTruthy();
    expect(new Set(ACHIEVEMENTS.map((a) => a.key)).size).toBe(ACHIEVEMENTS.length);
    expect(ACHIEVEMENTS.length).toBe(36); // 3 effort + 7 academic + 9 study + 8 consistency + 9 productivity (§19–23)
  });
  it('effort awards use the AVERAGE EFFORT GRADE, never the GPA: a 4.00 GPA with low effort grades earns nothing', () => {
    expect(earned({ reports: [rep('r', 'y2', 'semester1', '2027-01-30', [7, 7, 7], { official_gpa: 4, efforts: [3, 3, 3] })] }).filter((k) => k.startsWith('effort'))).toEqual([]);
    expect(earned({ reports: [rep('r', 'y2', 'semester1', '2027-01-30', [4, 4, 4], { official_gpa: 2.5, efforts: [4, 4, 4] })] }).filter((k) => k.startsWith('effort'))).toEqual(['effort_bronze', 'effort_silver', 'effort_gold']);
    // Off-scale effort values (e.g. a 1–7 scale) are never judged against the 1–4 thresholds; blanks are ignored.
    expect(earned({ reports: [rep('r', 'y2', 'semester1', '2027-01-30', [7, 7], { efforts: [6, 7] })] }).filter((k) => k.startsWith('effort'))).toEqual([]);
    expect(earned({ reports: [rep('r', 'y2', 'semester1', '2027-01-30', [7, 7, 7], { efforts: [4, null, 4] })] }).filter((k) => k.startsWith('effort'))).toEqual(['effort_bronze', 'effort_silver', 'effort_gold']);
  });
  it('effort awards: Bronze ≥ 3.60, Silver ≥ 3.80, Gold 4.00 (average effort grade, hundredths); higher implies lower', () => {
    // Five subjects: averages 3.4, 3.6, 3.8, 4.0 are exact; 3.75 from four subjects.
    const at = (avg: number) => {
      const efforts = avg === 3.75 ? [4, 4, 4, 3] : Array.from({ length: 5 }, (_, i) => (i < Math.round((avg - 3) * 5) ? 4 : 3));
      return earned({ reports: [rep('r', 'y2', 'semester1', '2027-01-30', efforts.map(() => 5), { efforts })] }).filter((k) => k.startsWith('effort'));
    };
    expect(at(3.4)).toEqual([]);
    expect(at(3.6)).toEqual(['effort_bronze']);
    expect(at(3.75)).toEqual(['effort_bronze']);
    expect(at(3.8)).toEqual(['effort_bronze', 'effort_silver']);
    expect(at(4.0)).toEqual(['effort_bronze', 'effort_silver', 'effort_gold']);
  });
  it('an exam report never earns an effort award, an interim never counts as a semester', () => {
    expect(earned({ reports: [rep('x', 'y2', 'exam', '2027-01-30', [7, 7], { official_gpa: 4, efforts: [4, 4] }), rep('i', 'y2', 'interim1', '2026-10-30', [7, 7], { official_gpa: 4, efforts: [4, 4] })] }).filter((k) => k.startsWith('effort') || k === 'semester_complete')).toEqual([]);
  });
  it('honours: Honor Roll ≥ 6.0, High Honors ≥ 6.5, Academic Excellence ≥ 6.75, Perfect Report all 7s', () => {
    const at = (g: number[]) => earned({ reports: [rep('r', 'y2', 'semester1', '2027-01-30', g)] }).filter((k) => ['honor_roll', 'high_honors', 'academic_excellence', 'perfect_report'].includes(k));
    expect(at([6, 6, 6, 5])).toEqual([]); // 5.75
    expect(at([6, 6, 6, 6])).toEqual(['honor_roll']);
    expect(at([7, 6, 6, 7])).toEqual(['honor_roll', 'high_honors']);
    expect(at([7, 7, 7, 6])).toEqual(['honor_roll', 'high_honors', 'academic_excellence']);
    expect(at([7, 7, 7, 7])).toEqual(['honor_roll', 'high_honors', 'academic_excellence', 'perfect_report']);
    expect(at([7, 7, 7, 7, 0].slice(0, 4))).toContain('perfect_report');
  });
  it('improvement between consecutive official reports: +0.5 Comeback, +1.0 Transformation; three 6.0+ in a row', () => {
    const r = (g1: number[], g2: number[]) => earned({ reports: [rep('a', 'y1', 'semester1', '2026-01-30', g1), rep('b', 'y1', 'semester2', '2026-06-15', g2)] });
    expect(r([5, 5], [5, 6])).toEqual(expect.arrayContaining(['comeback_student']));
    expect(r([5, 5], [5, 6])).not.toContain('academic_transformation');
    expect(r([5, 5], [6, 6])).toEqual(expect.arrayContaining(['comeback_student', 'academic_transformation']));
    expect(r([6, 6], [5, 6])).not.toContain('comeback_student');
    const three = earned({ reports: [rep('a', 'y1', 'semester1', '2026-01-30', [6, 6]), rep('b', 'y1', 'semester2', '2026-06-15', [6, 7]), rep('c', 'y2', 'semester1', '2027-01-30', [6, 6])] });
    expect(three).toContain('consistent_excellence');
  });
  it('study hours: every threshold, with the date the total was reached', () => {
    const hours = { first_steps: 1, getting_serious: 10, focused_student: 25, dedicated_scholar: 50, century_club: 100, study_master: 250, relentless: 500, road_to_excellence: 750, thousand_hour_club: 1000 };
    for (const [key, h] of Object.entries(hours)) {
      const days = Math.ceil(h / 10);
      const mk = (total: number) => Array.from({ length: days }, (_, i) => log(`2024-0${1 + Math.floor(i / 28) % 9}-${String(1 + (i % 28)).padStart(2, '0')}`, '08:00', Math.min(600, total - i * 600))).filter((l) => l.focus_minutes > 0);
      expect(ev({ logs: mk(h * 60) }).get(key)!.earned, key).not.toBeNull();
      expect(ev({ logs: mk(h * 60 - 1) }).get(key)!.earned, key).toBeNull();
    }
  });
  it('consistency without streaks: different days within 14 days; a gap never resets the total', () => {
    const days = (ds: string[]) => ds.map((d) => log(d, '17:00', 30));
    expect(ev({ logs: days(['2026-11-01', '2026-11-03', '2026-11-06', '2026-11-09', '2026-11-12']) }).get('finding_routine')!.earned!.on).toBe('2026-11-12');
    expect(ev({ logs: days(['2026-11-01', '2026-11-05', '2026-11-10', '2026-11-16', '2026-11-22']) }).get('finding_routine')!.earned).toBeNull();
    const thirty = Array.from({ length: 30 }, (_, i) => `2026-${String(1 + Math.floor(i / 3)).padStart(2, '0')}-${String(1 + (i % 3) * 9).padStart(2, '0')}`);
    expect(ev({ logs: days(thirty) }).get('strong_habits')!.earned).not.toBeNull();
    expect(ev({ logs: days(thirty.slice(0, 29)) }).get('strong_habits')!.earned).toBeNull();
  });
  it('subjects: Balanced Scholar (4 in a week) and Subject Explorer (6 overall)', () => {
    const subjects = ['Maths', 'English', 'Physics', 'History', 'Art', 'Music'].map((name, i) => subjectSchema.parse({ id: `sub${i}`, ...base, name }));
    const logs = subjects.map((s, i) => log(`2026-11-${String(2 + i).padStart(2, '0')}`, '17:00', 30, { subject_id: s.id }));
    const e = ev({ subjects, logs });
    expect(e.get('balanced_scholar')!.earned!.on).toBe('2026-11-05');
    expect(e.get('subject_explorer')!.earned!.on).toBe('2026-11-07');
  });
  it('productivity: on-time completions, and late ones do not count', () => {
    const a = (i: number, late = false) => assignmentSchema.parse({ id: `a${i}`, ...base, title: 't', due_date: '2026-11-10', status: 'done', completed_at: late ? '2026-11-12T10:00:00Z' : '2026-11-09T10:00:00Z' });
    expect(ev({ assignments: Array.from({ length: 10 }, (_, i) => a(i)) }).get('organized_student')!.earned).not.toBeNull();
    expect(ev({ assignments: [...Array.from({ length: 9 }, (_, i) => a(i)), a(9, true)] }).get('organized_student')!.earned).toBeNull();
  });
});

describe('achievements: celebration and stored history', () => {
  it('celebrates only the highest new tier of a family', () => {
    expect(celebrationGroup([{ key: 'effort_bronze' }, { key: 'effort_silver' }, { key: 'effort_gold' }, { key: 'first_steps' }]).map((x) => x.key)).toEqual(['effort_gold', 'first_steps']);
  });
  it('stable ids, idempotent, historical dates; corrections revoke and restore with the original date', () => {
    const rows: any[] = [];
    const db = { list: () => rows, create: (_t: string, r: any) => (rows.push({ ...r, revoked_at: null }), r), update: (_t: string, id: string, p: any) => Object.assign(rows.find((r) => r.id === id), p) };
    const reports = [rep('old', 'y1', 'semester1', '2026-01-30', [6, 6, 6, 6], { official_gpa: 3.8, efforts: [4, 4, 4, 4] })];
    const r1 = syncAchievements(db, ev({ reports }), { now: '2026-12-07T12:00:00Z', historicalBefore: '2026-11-23' });
    expect(r1.created).toEqual(expect.arrayContaining(['effort_bronze', 'effort_silver', 'honor_roll', 'semester_complete', 'academic_historian']));
    const hr = rows.find((r) => r.key === 'honor_roll');
    expect([hr.id, hr.earned_on, hr.historical, hr.year_id]).toEqual([achievementId('honor_roll'), '2026-01-30', true, 'y1']);
    expect(syncAchievements(db, ev({ reports }), { now: '2026-12-07T12:00:00Z', historicalBefore: '2026-11-23' }).created).toEqual([]);
    // The report was wrong: corrected to 5s → Honor Roll no longer qualifies.
    const corrected = [rep('old', 'y1', 'semester1', '2026-01-30', [5, 5, 5, 5], { official_gpa: 3.8, efforts: [4, 4, 4, 4] })];
    expect(syncAchievements(db, ev({ reports: corrected }), { now: '2026-12-08T12:00:00Z', historicalBefore: '2026-11-24' }).revoked).toEqual(['honor_roll']);
    // A later report qualifies again: restored with the ORIGINAL unlock date.
    const later = [...corrected, rep('new', 'y2', 'semester1', '2027-01-30', [6, 6, 7, 6])];
    expect(syncAchievements(db, ev({ reports: later }), { now: '2027-02-01T12:00:00Z', historicalBefore: '2027-01-18' }).restored).toEqual(['honor_roll']);
    expect([hr.revoked_at, hr.earned_on]).toEqual([null, '2026-01-30']);
    expect(rows.filter((r) => r.key === 'honor_roll')).toHaveLength(1);
  });
});

describe('achievements against a real database', () => {
  let db: AppDatabase;
  beforeEach(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myp-ach-'));
    fs.copyFileSync(path.join(__dirname, 'fixtures/v1.0.0-populated.sqlite'), path.join(dir, 'db.sqlite'));
    db = await AppDatabase.open(path.join(dir, 'db.sqlite'));
  });
  it('syncs from migrated data, records unlocks in an archived (read-only) year, and survives backup restore', () => {
    const y = (db.list('academic_years') as any[])[0];
    db.create('focus_logs', { started_at: '2026-11-02T09:00:00Z', ended_at: '2026-11-02T10:30:00Z', focus_minutes: 90, session_type: 'stopwatch', academic_year_id: y.id });
    db.create('reports', { academic_year_id: y.id, report_type: 'semester1', title: 'S1', issue_date: '2026-01-30', verified: true, entries: [{ id: 'e1', subject_name: 'Maths', myp_grade: 6 }, { id: 'e2', subject_name: 'Physics', myp_grade: 6 }] });
    db.update('academic_years', y.id, { status: 'archived', unlocked: false });
    const r = runAchievementSync(db as any, NOW);
    expect(r.created).toEqual(expect.arrayContaining(['first_steps', 'first_focus', 'honor_roll', 'semester_complete']));
    expect(runAchievementSync(db as any, NOW).created).toEqual([]);
    const snap = JSON.parse(JSON.stringify(db.exportAll()));
    const before = JSON.stringify(db.list('achievements'));
    db.restoreReplace(snap);
    expect(JSON.stringify(db.list('achievements'))).toBe(before);
    expect(runAchievementSync(db as any, NOW).created).toEqual([]);
  });
});


describe('2.2.1 Galactic Ascension progression', () => {
  it('rarity never goes down along either path, and every rarity has a distinct colour', () => {
    const order = Object.keys(RARITY_COLOR);
    for (const list of [ATLAS_STAGES, NOVA_STAGES]) for (let i = 1; i < list.length; i++) expect(order.indexOf(list[i].rarity)).toBeGreaterThanOrEqual(order.indexOf(list[i - 1].rarity));
    expect(new Set(Object.values(RARITY_COLOR)).size).toBe(order.length);
  });
  it('special sequences for Diamond, Mythic, Galactic Ascendant and Absolute Ascension; major ones on new body plans', () => {
    const t = (n: number) => evolutionTier('atlas', n);
    expect([t(10), t(12), t(18), t(26)]).toEqual(['diamond', 'mythic', 'galactic', 'absolute']);
    expect([t(2), t(3), t(6), t(13), t(17), t(21)]).toEqual(['major', 'standard', 'major', 'major', 'major', 'major']);
    expect(isMajor(ATLAS_STAGES, 26)).toBe(true);
    expect([evolutionTier('nova', 6), evolutionTier('nova', 11), evolutionTier('nova', 2)]).toEqual(['diamond', 'absolute', 'major']);
  });
  it('auras unlock from the highest forms reached and are never taken away', () => {
    expect(AURAS.every((a) => isAura(a.id))).toBe(true);
    expect(isAura('bought')).toBe(false);
    const a = unlockedAuras(10, 1);
    expect([...a].sort()).toEqual(['shards', 'sparks', 'wisps']);
    expect(unlockedAuras(26, 11).size).toBe(AURAS.length);
    // Every aura is reachable on its own path.
    for (const x of AURAS) expect(x.stage).toBeLessThanOrEqual(x.companion === 'atlas' ? ATLAS_STAGES.length : NOVA_STAGES.length);
  });
  it('settings: new keys accept the 26 forms; the 2.2.0 keys keep their old limits so 2.2.0 devices never reject synced settings', () => {
    const g = (p: object) => settingsSchema.parse({ gamification: p }).gamification;
    expect(g({ atlas_best: 26, atlas_form: 26, nova_form: 11, atlas_aura: 'absolute' })).toMatchObject({ atlas_best: 26, atlas_form: 26, nova_form: 11, atlas_aura: 'absolute' });
    expect(() => g({ atlas_form: 27 })).toThrow();
    expect(() => g({ atlas_look: 13 })).toThrow(); // unchanged 2.2.0 limit: 2.2.1 never writes it
    // Defaults: nothing equipped, nothing remembered yet (silent first run records the current forms).
    expect(g({})).toMatchObject({ atlas_best: null, atlas_form: null, nova_form: null, atlas_aura: null, nova_aura: null });
  });
});
