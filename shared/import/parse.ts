import type { Subject, TimetableCell, TimetableRow, ReportEntry } from '../schema';
import { EXAM_ENTRY_DEFAULTS } from '../schema';
import { uid } from '../dates';
import { inferEndTimes } from '../timetable';

/* ---------------- subject matching ---------------- */

const ALIASES: [RegExp, string][] = [
  [/\b(math|maths|matematicas|matemáticas|mathematics)\b/, 'mathematics'],
  [/\b(english( language( and| &) literature)?|ingles|inglés|lengua inglesa)\b/, 'english'],
  [/\b(spanish( language( and| &) literature)?|espanol|español|castellano|lengua y literatura)\b/, 'spanish'],
  [/\b(french|francés|frances)\b/, 'french'],
  [/\b(phys(ics)?|fisica|física)\b/, 'physics'],
  [/\b(chem(istry)?|quimica|química)\b/, 'chemistry'],
  [/\b(bio(logy)?|biologia|biología|bi)\b/, 'biology'],
  [/\b(geog(raphy)?|geografia|geografía)\b/, 'geography'],
  [/\b(hist(ory)?|historia)\b/, 'history'],
  [/\b(digital design|dig design|design|diseño|diseno)\b/, 'design'],
  [/\b(phe|ph ed|pe|physical ed(ucation)?|physical and health education|educacion fisica|educación física)\b/, 'phe'],
  [/\b(personal project|proyecto personal|pp)\b/, 'personal project'],
  [/\b(tok|theory of knowledge)\b/, 'tok'],
  [/\b(life skills)\b/, 'life skills'],
];

export const normalise = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 &]+/g, ' ').replace(/\s+/g, ' ').trim();
function canonical(s: string): string {
  const n = normalise(s);
  for (const [re, c] of ALIASES) if (re.test(n) || re.test(s.toLowerCase())) return c;
  return n;
}

/** Best existing subject for an extracted label, with a 0–1 score. Below 0.6 the UI asks the student. */
export function matchSubject(label: string, subjects: Pick<Subject, 'id' | 'name'>[]): { subject_id: string | null; score: number } {
  if (!label.trim()) return { subject_id: null, score: 0 };
  const c = canonical(label);
  let best: { subject_id: string | null; score: number } = { subject_id: null, score: 0 };
  for (const s of subjects) {
    const sc = canonical(s.name);
    let score = 0;
    if (sc === c) score = normalise(s.name) === normalise(label) ? 1 : 0.92;
    else {
      const a = new Set(c.split(' '));
      const b = new Set(sc.split(' '));
      const inter = [...a].filter((x) => b.has(x) && x.length > 2).length;
      score = inter ? (inter / Math.max(a.size, b.size)) * 0.8 : 0;
    }
    if (score > best.score) best = { subject_id: s.id, score };
  }
  return best;
}

/* ---------------- timetable ---------------- */

const DAY_RE = /\b(mon(day)?|tue(s(day)?)?|wed(nesday)?|thu(r(s(day)?)?)?|fri(day)?|sat(urday)?|sun(day)?|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|day\s*\d+|d[ií]a\s*\d+)\b/i;
const TIME_RE = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/g;
const TEACHER_RE = /^(mr|mrs|ms|miss|mx|dr|prof|sr|sra|srta|profe)\.?\s/i;

export function classifyCellText(text: string): TimetableCell['kind'] {
  const t = normalise(text);
  if (!t) return 'free';
  if (/\b(registration|homeroom|tutor( time)?|reg)\b/.test(t)) return 'registration';
  if (/\b(lunch|almuerzo)\b/.test(t)) return 'lunch';
  if (/\b(break|recess|recreo|snack)\b/.test(t)) return 'break';
  if (/\b(study( period)?|estudio)\b/.test(t)) return 'study';
  if (/\b(free( period)?|libre)\b/.test(t)) return 'free';
  return 'lesson';
}

/** Split a cell like "Chemistry / 10/Sci B Chem/CAF / Ms Averre-Francis / 64". */
export function parseCellText(text: string) {
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const out = { label: '', class_code: '', teacher: '', room: '', corrected: false };
  const rest: string[] = [];
  for (const l of lines) {
    if (!out.teacher && TEACHER_RE.test(l)) out.teacher = l;
    else if (!out.class_code && /\//.test(l)) out.class_code = l;
    else rest.push(l);
  }
  out.label = rest.shift() ?? '';
  // Room: a short final token like "H8", "64", "56A", "Lab 2". OCR often confuses 1/l/L, 5/s, 4/a, 0/O.
  const last = rest.length ? rest[rest.length - 1] : '';
  if (/^([A-Z]{0,3}\s?\d{1,3}[A-Z]?|[Ll]ab\s?\d+|[Rr]oom\s?\w+|[Aa]ula\s?\w+)$/.test(last)) out.room = rest.pop()!;
  else if (last && last.length <= 4 && !/\s/.test(last) && rest.length + (out.teacher ? 1 : 0) >= 1 && (out.teacher || out.class_code)) {
    const fixed = last.replace(/^([A-Z])[lLIi|!]$/, '$11').replace(/^([A-Z])s$/, '$15').replace(/^[aA](\d)$/, '4$1').replace(/^([A-Z]?\d*)[Oo]$/, '$10');
    out.room = fixed;
    out.corrected = true;
    rest.pop();
  }
  if (!out.class_code && rest.length) out.class_code = rest.join(' ');
  return out;
}

/** "P1 07:10", "Reg 07:00", "Break 08:50", "Period 3 9:10-10:00". */
export function parsePeriodLabel(text: string): { label: string; start: string | null; end: string | null; kind: TimetableRow['kind'] } {
  const times = [...text.matchAll(TIME_RE)].map((m) => `${m[1].padStart(2, '0')}:${m[2]}`);
  let label = text.replace(TIME_RE, '').replace(/[-–]/g, ' ').replace(/\s+/g, ' ').trim() || (times[0] ?? '');
  // Common OCR confusions in period numbers: "PL"/"PI"/"P|" → "P1", "PO" → "P0", "PS" → "P5".
  label = label.replace(/^(P|Period|Periodo|Per\.?)\s*([lLI|i!]|[0-9OoSZ]{1,2})$/i, (_m, p: string, n: string) => `${p}${p.length > 1 ? ' ' : ''}${n.replace(/[lLI|i!]/g, '1').replace(/[Oo]/g, '0').replace(/S/g, '5').replace(/Z/g, '2')}`);
  const k = classifyCellText(label);
  const kind: TimetableRow['kind'] = k === 'break' ? 'break' : k === 'lunch' ? 'lunch' : k === 'registration' ? 'registration' : 'lesson';
  return { label, start: times[0] ?? null, end: times[1] ?? null, kind };
}

export interface GridText {
  row: number;
  col: number;
  rowspan: number;
  colspan: number;
  text: string;
  confidence: number;
  colour?: string;
}

export interface TimetableDraft {
  columns: string[];
  rows: TimetableRow[];
  cells: TimetableCell[];
  colours: Record<string, string>;
  issues: string[];
  rotationGuess: 'weekdays' | 'week_ab' | 'day_cycle';
  weekdays: number[];
}

const WD: Record<string, number> = { mon: 1, lun: 1, tue: 2, mar: 2, wed: 3, mie: 3, thu: 4, jue: 4, fri: 5, vie: 5, sat: 6, sab: 6, sun: 0, dom: 0 };

/**
 * Turn a detected grid (header row = days, first column = periods) into a timetable draft. Uncertain cells
 * keep low confidence so the review screen highlights them; nothing is accepted silently.
 */
export function buildTimetable(grid: GridText[], subjects: Pick<Subject, 'id' | 'name'>[]): TimetableDraft {
  const issues: string[] = [];
  const maxRow = Math.max(...grid.map((g) => g.row + g.rowspan - 1));
  const maxCol = Math.max(...grid.map((g) => g.col + g.colspan - 1));
  const at = (r: number, c: number) => grid.find((g) => g.row <= r && r < g.row + g.rowspan && g.col <= c && c < g.col + g.colspan);
  // Find the header row: first row with ≥2 day-like labels.
  let headerRow = 0;
  for (let r = 0; r <= Math.min(maxRow, 3); r++) {
    const n = Array.from({ length: maxCol + 1 }, (_, c) => at(r, c)?.text ?? '').filter((t) => DAY_RE.test(t)).length;
    if (n >= 2) {
      headerRow = r;
      break;
    }
  }
  const columns: string[] = [];
  const weekdays: number[] = [];
  for (let c = 1; c <= maxCol; c++) {
    const t = (at(headerRow, c)?.text || `Day ${c}`).replace(/\s+/g, ' ').trim().slice(0, 40);
    columns.push(t);
    const k = normalise(t).slice(0, 3);
    weekdays.push(WD[k] ?? ((c - 1) % 5) + 1);
    if ((at(headerRow, c)?.confidence ?? 1) < 0.75) issues.push(`Column ${c} heading “${t}” is uncertain.`);
  }
  const hasAB = columns.some((c) => /\bA$/.test(c)) && columns.some((c) => /\bB$/.test(c));
  const isCycle = columns.every((c) => /\b(day|d[ií]a)\s*\d+/i.test(c));
  let rows: TimetableRow[] = [];
  for (let r = headerRow + 1; r <= maxRow; r++) {
    const head = at(r, 0);
    const p = parsePeriodLabel(head?.text ?? '');
    // A row whose day cells are all empty and whose label says break/lunch is a break row.
    const allEmpty = Array.from({ length: maxCol }, (_, i) => at(r, i + 1)?.text.trim() ?? '').every((t) => !t);
    rows.push({ id: uid(), label: (p.label || `Row ${r}`).slice(0, 40), start: p.start, end: p.end, kind: allEmpty && p.kind === 'lesson' ? 'other' : p.kind });
    if (!p.start) issues.push(`No time found for row “${p.label || r}”.`);
  }
  rows = inferEndTimes(rows) as TimetableRow[];
  const cells: TimetableCell[] = [];
  const colours: Record<string, string> = {};
  const seen = new Set<GridText>();
  for (let r = headerRow + 1; r <= maxRow; r++) {
    for (let c = 1; c <= maxCol; c++) {
      const g = at(r, c);
      if (!g || seen.has(g)) continue;
      seen.add(g);
      const parsed = parseCellText(g.text);
      const rowKind = rows[r - headerRow - 1].kind;
      // OCR noise in an empty cell (e.g. "oo" from a border) is treated as empty.
      const noise = g.text.replace(/[^\p{L}\p{N}]/gu, '').length < 3 && g.confidence < 0.6;
      if (noise) Object.assign(parsed, { label: '', class_code: '', teacher: '', room: '', corrected: false }), (g.text = '');
      let kind = classifyCellText(parsed.label || g.text);
      if (!g.text.trim()) kind = rowKind === 'break' ? 'break' : rowKind === 'lunch' ? 'lunch' : rowKind === 'other' ? 'break' : 'free';
      const m = kind === 'lesson' ? matchSubject(parsed.label, subjects) : { subject_id: null, score: 1 };
      let confidence = g.confidence;
      if (parsed.corrected) {
        confidence = Math.min(confidence, 0.7);
        issues.push(`Room “${parsed.room}” (${columns[c - 1]}, ${rows[r - headerRow - 1].label}) was corrected from unclear text — please check.`);
      }
      if (kind === 'lesson' && m.score < 0.6) {
        confidence = Math.min(confidence, 0.6);
        issues.push(`“${parsed.label}” (${columns[c - 1]}, ${rows[r - headerRow - 1].label}) does not match a subject yet.`);
      }
      const colSpan = Math.max(1, g.colspan);
      for (let cc = c; cc < c + colSpan; cc++) {
        cells.push({ col: cc - 1, row: Math.max(0, r - headerRow - 1), rowspan: Math.min(g.rowspan, maxRow - r + 1, 10), kind, subject_id: m.subject_id, label: parsed.label.slice(0, 120), class_code: parsed.class_code.slice(0, 120), teacher: parsed.teacher.slice(0, 120), room: parsed.room.slice(0, 60), confidence });
      }
      if (g.colour && g.colour !== '#ffffff') colours[`${c - 1}:${r - headerRow - 1}`] = g.colour;
    }
  }
  // Consecutive identical lessons in the same column = a double period (kept as one cell spanning two rows).
  const merged: TimetableCell[] = [];
  for (const cell of cells.sort((a, b) => a.col - b.col || a.row - b.row)) {
    const prev = merged[merged.length - 1];
    if (prev && prev.col === cell.col && prev.row + prev.rowspan === cell.row && cell.kind === 'lesson' && prev.kind === 'lesson' && prev.label === cell.label && prev.class_code === cell.class_code && prev.teacher === cell.teacher && prev.room === cell.room)
      prev.rowspan += cell.rowspan;
    else merged.push({ ...cell });
  }
  return { columns, rows, cells: merged, colours, issues, rotationGuess: hasAB ? 'week_ab' : isCycle ? 'day_cycle' : 'weekdays', weekdays };
}

/* ---------------- CSV / spreadsheet ---------------- */

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  const sep = (text.split('\n')[0].match(/;/g)?.length ?? 0) > (text.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"', i++);
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) (row.push(cell), (cell = ''));
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) (row.push(cell), rows.push(row));
  return rows.filter((r) => r.some((c) => c.trim()));
}

export function gridFromRows(rows: string[][]): GridText[] {
  return rows.flatMap((r, ri) => r.map((text, ci) => ({ row: ri, col: ci, rowspan: 1, colspan: 1, text: text.replace(/\s*\|\s*/g, '\n'), confidence: 1 })));
}

/* ---------------- report cards ---------------- */

export interface ReportDraft {
  entries: ReportEntry[];
  issues: string[];
  official_gpa: number | null;
}

/**
 * Parse report text (PDF text layer or OCR) into subject entries. Recognises "Subject … grade effort" rows such as
 * "Biology 6 3", criterion levels ("A: 6 B: 7"), MINED values and teacher lines. Unknown values stay empty.
 */
export function parseReportText(text: string, subjects: Pick<Subject, 'id' | 'name'>[], programme: 'myp' | 'ibdp' | string = 'myp'): ReportDraft {
  const lines = text.split(/\n+/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const entries: ReportEntry[] = [];
  const issues: string[] = [];
  let gpa: number | null = null;
  let cur: ReportEntry | null = null;
  const KNOWN = /(math|english|spanish|espa|french|physic|chem|biolog|geograph|histor|design|physical|personal project|tok|theory of knowledge|visual art|music|drama|literature|science|ciencias|matem|qu[ií]mica|f[ií]sica|biolog|historia|geograf|lengua|educaci[oó]n)/i;
  for (const line of lines) {
    const g = line.match(/\b(cumulative )?gpa[:\s]+([0-4](?:[.,]\d{1,2})?)\b/i);
    if (g) gpa = +g[2].replace(',', '.');
    // 2.2.0 exam reports: a percentage ("78%") and a score ("25/32") may sit on the subject line or below it.
    const pct = line.match(/(\d{1,3}(?:[.,]\d+)?)\s*%/);
    const frac = line.match(/(?<![\/\d])(\d{1,3})\s*\/\s*(\d{1,3})(?![\/\d])/);
    const core = line.replace(/(\d{1,3}(?:[.,]\d+)?)\s*%/g, ' ').replace(/(?<![\/\d])\d{1,3}\s*\/\s*\d{1,3}(?![\/\d])/g, ' ').replace(/\b(total|score|percentage|porcentaje|puntaje)\b[:\s]*/gi, ' ').replace(/\s+/g, ' ').trim();
    const setScore = (e: ReportEntry) => {
      if (pct) { const v = +pct[1].replace(',', '.'); if (v >= 0 && v <= 100) e.percent = v; }
      if (frac) { const t = +frac[1], m = +frac[2]; if (m > 0 && t <= m) (e.total = t), (e.max_total = m); else issues.push(`${e.subject_name}: “${frac[0]}” is not a valid score.`); }
    };
    const nameMatch = core.match(/^([A-Za-zÁÉÍÓÚÑáéíóúñü&,.\s-]{3,80}?)(?:\s+(\d{1,2}(?:[.,]\d{1,2})?))?(?:\s+(\d{1,2}(?:[.,]\d)?))?(?:\s+(\d{1,2}(?:[.,]\d)?))?\s*$/);
    if (nameMatch && KNOWN.test(nameMatch[1]) && !/progress summary|final grade|effort|subject/i.test(nameMatch[1])) {
      const name = nameMatch[1].trim();
      const nums = [nameMatch[2], nameMatch[3], nameMatch[4]].filter(Boolean).map((n) => +n!.replace(',', '.'));
      const m = matchSubject(name, subjects);
      cur = { id: uid(), subject_name: name, subject_id: m.score >= 0.6 ? m.subject_id : null, myp_grade: null, ib_grade: null, mined: null, gpa: null, usa: null, effort: null, criteria: { A: null, B: null, C: null, D: null }, teacher: '', comment: '', confidence: m.score >= 0.6 ? 0.9 : 0.6, ...EXAM_ENTRY_DEFAULTS };
      // First number = final grade, second = effort (common layout). Validate ranges.
      if (nums.length) {
        const first = nums[0];
        if (programme === 'ibdp') {
          if (first >= 1 && first <= 7 && Number.isInteger(first * 2)) cur.ib_grade = first;
          else if (first > 7 && first <= 10) cur.mined = first;
        } else if (Number.isInteger(first) && first >= 1 && first <= 7) cur.myp_grade = first;
        else if (first > 7 && first <= 10) cur.mined = first;
        else issues.push(`${name}: “${first}” is not a valid grade.`);
        if (nums[1] !== undefined && Number.isInteger(nums[1]) && nums[1] >= 0 && nums[1] <= 10) cur.effort = nums[1];
      } else {
        cur.confidence = 0.5;
        issues.push(`${name}: no grade found on the same line.`);
      }
      setScore(cur);
      if (!cur.subject_id) issues.push(`“${name}” does not match one of your subjects yet.`);
      entries.push(cur);
      continue;
    }
    if (!cur) continue;
    if ((pct || frac) && core.length < 3) { setScore(cur); continue; }
    const when = line.match(/\b(?:date|fecha|exam date)\b[:\s]*(\d{4})-(\d{2})-(\d{2})|\b(?:date|fecha|exam date)\b[:\s]*(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})/i);
    if (when) {
      const [y, m, d] = when[1] ? [when[1], when[2], when[3]] : [when[6], when[5].padStart(2, '0'), when[4].padStart(2, '0')];
      if (+m >= 1 && +m <= 12 && +d >= 1 && +d <= 31) cur.exam_date = `${y}-${m}-${d}`;
      continue;
    }
    const crit = [...line.matchAll(/\b(?:criterion|criterio|crit\.?)?\s*([ABCD])\s*[:=-]\s*([0-8])\b/gi)];
    if (crit.length) {
      for (const c of crit) (cur.criteria as any)[c[1].toUpperCase()] = +c[2];
      continue;
    }
    const mined = line.match(/\bmined[:\s]+(\d{1,2}(?:[.,]\d{1,2})?)/i);
    if (mined) {
      cur.mined = +mined[1].replace(',', '.');
      continue;
    }
    if (!cur.teacher && /^[A-ZÁÉÍÓÚÑ][a-záéíóúñü]+(\s+(?:de|del|la|las|los|y|van|von|da|do|dos)?\s*[A-ZÁÉÍÓÚÑ][A-Za-záéíóúñü'’]*(?:-[A-ZÁÉÍÓÚÑ][A-Za-záéíóúñü'’]*)?){1,5}$/.test(line)) {
      cur.teacher = line;
      continue;
    }
    if (line.length > 25 && /[a-z]/.test(line)) cur.comment = (cur.comment ? cur.comment + '\n' : '') + line;
  }
  const dupes = entries.filter((e, i) => entries.findIndex((x) => x.subject_id && x.subject_id === e.subject_id) !== i);
  for (const d of dupes) issues.push(`${d.subject_name} appears more than once — check for a duplicated page.`);
  if (!entries.length) issues.push('No subjects with grades were recognised. Enter them manually or try a clearer image.');
  return { entries, issues, official_gpa: gpa };
}
