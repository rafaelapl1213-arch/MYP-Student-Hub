import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import path from 'node:path';
import * as tesseract from 'tesseract.js';
import { syntheticTimetableImage, type RenderedImage } from './helpers/render';
import { detectGrid } from '../shared/import/grid';
import { createTesseract, ocrTableImage, type OcrEngine } from '../shared/import/ocr';
import { buildTimetable, parseCellText, parsePeriodLabel, matchSubject, parseCsv, gridFromRows, classifyCellText } from '../shared/import/parse';

const subjects = ['Chemistry', 'Geography', 'English', 'Physics', 'Spanish', 'Mathematics', 'History'].map((n) => ({ id: n.toLowerCase(), name: n }));
let ocr: OcrEngine;
let img: RenderedImage;

beforeAll(async () => {
  img = await syntheticTimetableImage();
  ocr = await createTesseract(tesseract, { langs: 'eng', langPath: path.join(process.cwd(), 'node_modules/@tesseract.js-data/eng/4.0.0_best_int') });
}, 120000);
afterAll(async () => ocr?.terminate());

describe('grid detection', () => {
  it('finds rows, columns, the merged break row and the double period', () => {
    const g = detectGrid(img.raw)!;
    expect(g.xs).toHaveLength(7); // 6 columns
    expect(g.ys).toHaveLength(7); // header + 5 rows
    const brk = g.cells.find((c) => c.row === 4 && c.col === 1)!;
    expect(brk.colspan).toBe(5);
    const chem = g.cells.find((c) => c.row === 2 && c.col === 1)!;
    expect(chem.rowspan).toBe(2);
  });
});

describe('OCR → structured timetable (synthetic image, local Tesseract)', () => {
  it('reconstructs days, periods, times, subjects, teachers, rooms, breaks, study/free periods and shading', async () => {
    const res = (await ocrTableImage(img.raw, img.buf, ocr))!;
    expect(res).not.toBeNull();
    const d = buildTimetable(res.cells, subjects);
    expect(d.columns).toEqual(['Monday A', 'Tuesday A', 'Wednesday A', 'Thursday A', 'Friday A']);
    expect(d.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(d.rows.map((r) => [r.label, r.start, r.end, r.kind])).toEqual([
      ['Reg', '07:00', '07:10', 'registration'],
      ['P1', '07:10', '08:00', 'lesson'],
      ['P2', '08:00', '08:50', 'lesson'],
      ['Break', '08:50', '09:10', 'break'],
      ['P3', '09:10', '10:00', 'lesson'],
    ]);
    const cell = (col: number, row: number) => d.cells.find((c) => c.col === col && c.row <= row && row < c.row + c.rowspan)!;
    expect(cell(0, 1)).toMatchObject({ subject_id: 'chemistry', rowspan: 2, teacher: 'Ms Rivera', room: '64' });
    expect(cell(3, 1)).toMatchObject({ subject_id: 'physics', room: '56A' });
    expect(cell(3, 1).rowspan).toBe(2); // Thursday P1+P2 double physics
    expect(cell(4, 2)).toMatchObject({ subject_id: 'mathematics', teacher: 'Mrs Reyes', room: 'T1' });
    // Values that needed correction are flagged for review, never silently trusted.
    for (const c of d.cells) if (c.room && !/^(64|H1|40|56A|H8|45|T1|H5)$/.test(c.room)) expect(c.confidence).toBeLessThan(0.75);
    expect(d.issues.some((i) => /corrected from unclear text/.test(i))).toBe(true);
    expect(cell(2, 3).kind).toBe('break');
    expect(cell(0, 4).kind).toBe('study');
    expect(cell(4, 4).kind).toBe('free');
    expect(cell(0, 0).kind).toBe('registration');
    const near = (hex: string, ref: string) => [1, 3, 5].every((i) => Math.abs(parseInt(hex.slice(i, i + 2), 16) - parseInt(ref.slice(i, i + 2), 16)) <= 6);
    const shaded = Object.entries(d.colours).filter(([, c]) => near(c, '#dbe7f3')).map(([k]) => k);
    expect(shaded.length).toBeGreaterThanOrEqual(3);
    expect(shaded.every((k) => k.startsWith('3:'))).toBe(true); // only the Thursday column was shaded
  }, 120000);
});

describe('parsers', () => {
  it('cell text', () => {
    expect(parseCellText('Chemistry\n10/Sci B Chem/CAF\nMs Averre-Francis\n64')).toEqual({ label: 'Chemistry', class_code: '10/Sci B Chem/CAF', teacher: 'Ms Averre-Francis', room: '64', corrected: false });
    expect(parseCellText('Maths\n10/Maths\nMrs R\nTL')).toMatchObject({ room: 'T1', corrected: true });
    expect(parseCellText('Spanish\n10D/Spanish\nMs D\na5')).toMatchObject({ room: '45', corrected: true });
    expect(parseCellText('Physical Ed\n10D/PH Ed\nMiss Centeno Fuentes')).toMatchObject({ label: 'Physical Ed', teacher: 'Miss Centeno Fuentes', room: '' });
    expect(classifyCellText('Registration')).toBe('registration');
    expect(classifyCellText('Almuerzo')).toBe('lunch');
    expect(classifyCellText('')).toBe('free');
  });
  it('period labels', () => {
    expect(parsePeriodLabel('P4 10:00')).toEqual({ label: 'P4', start: '10:00', end: null, kind: 'lesson' });
    expect(parsePeriodLabel('Period 3 9:10-10:00')).toEqual({ label: 'Period 3', start: '09:10', end: '10:00', kind: 'lesson' });
    expect(parsePeriodLabel('Lunch 12:30').kind).toBe('lunch');
    expect(parsePeriodLabel('PL 07:10').label).toBe('P1');
    expect(parsePeriodLabel('PO 07:10').label).toBe('P0');
    expect(parsePeriodLabel('Period l').label).toBe('Period 1');
    expect(parsePeriodLabel('Break 08:50').label).toBe('Break');
  });
  it('subject matching across English/Spanish/abbreviations; unknown labels stay unmatched', () => {
    const subs = [...subjects, { id: 'phe', name: 'Physical and Health Education' }, { id: 'des', name: 'Design' }];
    expect(matchSubject('Physical Ed', subs).subject_id).toBe('phe');
    expect(matchSubject('Digital Design', subs).subject_id).toBe('des');
    expect(matchSubject('Matemáticas', subs).subject_id).toBe('mathematics');
    expect(matchSubject('Química', subs).subject_id).toBe('chemistry');
    expect(matchSubject('English Language and Literature', subs).subject_id).toBe('english');
    expect(matchSubject('Life Skills', subs).score).toBeLessThan(0.6);
  });
  it('CSV/spreadsheet timetables (with quoted cells and semicolons)', () => {
    const rows = parseCsv('P;Monday;Tuesday\n"P1 07:10";"Chemistry | 10/Sci | Ms Rivera | 64";Geography\nLunch 12:00;;\n');
    const d = buildTimetable(gridFromRows(rows), subjects);
    expect(d.columns).toEqual(['Monday', 'Tuesday']);
    expect(d.cells.find((c) => c.col === 0 && c.row === 0)).toMatchObject({ subject_id: 'chemistry', teacher: 'Ms Rivera', room: '64' });
    expect(d.rows[1].kind).toBe('lunch');
  });
  it('rotation guesses', () => {
    const ab = buildTimetable(gridFromRows([['P', 'Monday A', 'Monday B'], ['P1 08:00', 'Maths', 'English']]), subjects);
    expect(ab.rotationGuess).toBe('week_ab');
    const cyc = buildTimetable(gridFromRows([['P', 'Day 1', 'Day 2', 'Day 3'], ['P1 08:00', 'Maths', 'English', 'History']]), subjects);
    expect(cyc.rotationGuess).toBe('day_cycle');
  });
});

describe('report card text parsing (synthetic)', () => {
  const subs = [{ id: 'bio', name: 'Biology' }, { id: 'chem', name: 'Chemistry' }, { id: 'eng', name: 'English' }, { id: 'spa', name: 'Spanish' }, { id: 'phe', name: 'Physical and Health Education' }, { id: 'phy', name: 'Physics' }];
  const text = `Progress summary for subjects Final grade Effort
Biology 6 3
Ana Teresa Gómez De León
Chemistry 7 3
Laura Smith-Jones
English Language and Literature 6 4
Criterion A: 6 B: 7 C: 5 D: 6
Lengua y Literatura Española 7 4
Physical and Health Education 9 4
Physics 7 4
Peter McDonald
Shows excellent analytical thinking in practical work and explains results clearly.
Cumulative GPA: 3.75`;
  it('extracts subjects, grades, effort, teachers, criteria, comments and GPA; flags invalid grades', async () => {
    const { parseReportText } = await import('../shared/import/parse');
    const r = parseReportText(text, subs);
    expect(r.entries.map((e) => [e.subject_id, e.myp_grade, e.effort])).toEqual([['bio', 6, 3], ['chem', 7, 3], ['eng', 6, 4], ['spa', 7, 4], ['phe', null, 4], ['phy', 7, 4]]);
    expect(r.entries[0].teacher).toBe('Ana Teresa Gómez De León');
    expect(r.entries[1].teacher).toBe('Laura Smith-Jones');
    expect(r.entries[5].teacher).toBe('Peter McDonald');
    expect(r.entries[2].criteria).toEqual({ A: 6, B: 7, C: 5, D: 6 });
    expect(r.entries[5].comment).toMatch(/analytical thinking/);
    expect(r.official_gpa).toBe(3.75);
    // 9 is a MINED-scale value, not an MYP grade: stored as MINED, never as an invented MYP grade.
    expect(r.entries[4].mined).toBe(9);
  });
  it('reports nothing found instead of inventing grades', async () => {
    const { parseReportText } = await import('../shared/import/parse');
    const r = parseReportText('Dear parents, the school year ends soon.', subs);
    expect(r.entries).toEqual([]);
    expect(r.issues[0]).toMatch(/No subjects/);
  });
});
