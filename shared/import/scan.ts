import type { Subject } from '../schema';
import { matchSubject } from './parse';
import { pad, addDays, timeToMinutes, minutesToTime } from '../dates';

/**
 * 2.1.0: deterministic readers for screenshots/photos of grade pages and exam timetables (text from the on-device
 * OCR or a PDF text layer). They never invent values: anything not found stays null and is flagged for review.
 */

const MONTHS: Record<string, number> = { jan: 1, ene: 1, feb: 2, mar: 3, apr: 4, abr: 4, may: 5, jun: 6, jul: 7, aug: 8, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dec: 12, dic: 12 };
const mon = (w: string) => MONTHS[w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').slice(0, 3)] ?? null;
const valid = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
const iso = (y: number, m: number, d: number) => (valid(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : null);
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|abr|ago|dic)';

/**
 * First date in a line. Without a year, the occurrence nearest to `today` in the given direction is used and the
 * result is marked `guessedYear`. d/m vs m/d follows `pref`; a slash date that could be either without a preference is
 * returned as ambiguous (null date) rather than guessed.
 */
export function findDate(line: string, today: string, pref: 'dmy' | 'mdy' | 'ymd' = 'dmy', prefer: 'past' | 'future' = 'past'): { date: string | null; guessedYear?: boolean; ambiguous?: boolean } | null {
  const s = line.toLowerCase();
  let m = s.match(/\b(20\d\d)[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) return { date: iso(+m[1], +m[2], +m[3]) };
  m = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    const [a, b] = [+m[1], +m[2]];
    if (a > 12 && b <= 12) return { date: iso(y, b, a) };
    if (b > 12 && a <= 12) return { date: iso(y, a, b) };
    return { date: pref === 'mdy' ? iso(y, a, b) : iso(y, b, a) };
  }
  const withYear = (mm: number, d: number, y?: string) => {
    if (y) return { date: iso(+y, mm, d) };
    const ty = +today.slice(0, 4);
    const cands = [ty - 1, ty, ty + 1].map((yy) => iso(yy, mm, d)).filter((x): x is string => !!x);
    const pick = prefer === 'past' ? [...cands].reverse().find((c) => c <= addDays(today, 7)) : cands.find((c) => c >= addDays(today, -7));
    return { date: pick ?? null, guessedYear: true };
  };
  m = s.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:de\\s+)?${MONTH_RE}\\.?(?:\\s+(?:de\\s+|del\\s+)?(20\\d\\d))?`));
  if (m && mon(m[2])) return withYear(mon(m[2])!, +m[1], m[3]);
  m = s.match(new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?(?:,?\\s+(20\\d\\d))?`));
  if (m && mon(m[1])) return withYear(mon(m[1])!, +m[2], m[3]);
  return null;
}

const TIME_G = /\b([01]?\d|2[0-3])[:.h]([0-5]\d)\s*(am|pm|a\.m\.|p\.m\.)?/gi;
function times(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(TIME_G)) {
    let h = +m[1];
    const mer = m[3]?.toLowerCase().replace(/\./g, '');
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    out.push(`${pad(h)}:${m[2]}`);
  }
  return out;
}

/* ---------------- grades ---------------- */

export type Lvl = number | null;
export interface GradeDraft {
  key: string;
  subject_label: string;
  subject_id: string | null;
  subject_score: number;
  title: string;
  date: string | null;
  levels: { A: Lvl; B: Lvl; C: Lvl; D: Lvl };
  max_levels: { A: number; B: number; C: number; D: number };
  /** null = not stated on the page: the student must choose before saving. */
  classification: 'summative' | 'formative' | null;
  feedback: string;
  issues: string[];
}

const CRIT_RE = /(?:^|[\s(|,;])(?:criterion|criteria|criterio|crit\.?)?\s*([ABCD])\b\s*(?:[:\-–).]|\s)\s*(?:[a-záéíóúñ ,&/'’-]{0,45}?[:\-–]?\s*)?(\d{1,2}|n\/?a|—|-|–)\s*(?:(?:\/|out of|of|de)\s*(\d{1,2}))?/gi;

/** Grade pages: one or more assessments per image. */
export function parseGradeText(text: string, subjects: Pick<Subject, 'id' | 'name'>[], today: string, pref: 'dmy' | 'mdy' | 'ymd' = 'dmy'): GradeDraft[] {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out: GradeDraft[] = [];
  let cur = null as GradeDraft | null;
  let inFeedback = false;
  let pendingTitle: string[] = [];
  const fresh = (): GradeDraft => ({ key: String(out.length + 1), subject_label: '', subject_id: null, subject_score: 0, title: '', date: null, levels: { A: null, B: null, C: null, D: null }, max_levels: { A: 8, B: 8, C: 8, D: 8 }, classification: null, feedback: '', issues: [] });
  const hasLevels = (g: GradeDraft | null) => !!g && Object.values(g.levels).some((v) => v !== null);
  const close = () => { if (cur && (hasLevels(cur) || cur.title)) out.push(cur); cur = null; inFeedback = false; };
  for (const line of lines) {
    const subj = matchSubject(line.replace(/[-–:|].*$/, ''), subjects);
    const isSubjectLine = subj.score >= 0.9 && line.length <= 60;
    const crits = [...line.matchAll(CRIT_RE)].filter((m) => /criteri|crit|^[\s(|,;]*[ABCD]\s*[:\-–).]/i.test(m[0]) || /\/|of|de/.test(m[0]));
    const cls = /\b(summative|sumativ[ao]|final assessment)\b/i.test(line) ? 'summative' : /\b(formative|formativ[ao]|practice)\b/i.test(line) ? 'formative' : null;
    const date = findDate(line, today, pref, 'past');
    const fb = line.match(/^(?:teacher\s+)?(?:comments?|feedback|comentarios?|retroalimentaci[oó]n)\s*[:\-–]?\s*(.*)$/i);
    // A new assessment starts at a subject heading, or when a criterion already filled shows up again.
    if (isSubjectLine && (hasLevels(cur) || cur?.subject_id)) close();
    if (crits.length && cur && crits.some((m) => cur!.levels[m[1].toUpperCase() as 'A'] !== null)) {
      const c0: GradeDraft = cur;
      const subjectKeep: Pick<GradeDraft, 'subject_label' | 'subject_id' | 'subject_score'> = { subject_label: c0.subject_label, subject_id: c0.subject_id, subject_score: c0.subject_score };
      close();
      cur = { ...fresh(), ...subjectKeep };
    }
    if (!cur) { cur = fresh(); if (pendingTitle.length) { cur.title = pendingTitle[pendingTitle.length - 1]; pendingTitle = []; } }
    const g = cur as GradeDraft;
    if (isSubjectLine && !g.subject_id) { g.subject_label = line.replace(/[-–:|].*$/, '').trim(); g.subject_id = subj.subject_id; g.subject_score = subj.score; const rest = line.replace(/^[^-–:|]*[-–:|]\s*/, ''); if (rest !== line && rest && !g.title) g.title = rest; inFeedback = false; continue; }
    if (fb) { inFeedback = true; if (fb[1]) g.feedback = (g.feedback + ' ' + fb[1]).trim(); continue; }
    if (crits.length) {
      inFeedback = false;
      for (const m of crits) {
        const k = m[1].toUpperCase() as 'A' | 'B' | 'C' | 'D';
        const raw = m[2];
        const max = m[3] ? +m[3] : 8;
        if (!/^\d+$/.test(raw)) continue; // "n/a" or a dash: not assessed, stays missing
        const v = +raw;
        if (!m[3]) g.issues.push(`Criterion ${k}: no maximum found, 8 assumed`);
        if (max < 1 || max > 8 || v > max) { g.issues.push(`Criterion ${k}: ${v}/${max} is not a valid level — check it`); continue; }
        g.levels[k] = v;
        g.max_levels[k] = max;
      }
      if (cls && !g.classification) g.classification = cls;
      if (date?.date && !g.date) g.date = date.date;
      continue;
    }
    if (cls && !g.classification) { g.classification = cls; if (!date && line.length < 30) continue; }
    if (date && !g.date) { if (date.date) g.date = date.date; if (date.guessedYear) g.issues.push('Year not shown — check the date'); if (line.replace(/[\d/.\-,]/g, '').trim().length < 14) continue; }
    if (inFeedback) { g.feedback = (g.feedback + ' ' + line).trim(); continue; }
    if (!hasLevels(g) && !g.title && line.length >= 3 && line.length <= 120 && !/^(grade|level|nivel|total|score|puntaje)\b/i.test(line)) { g.title = line; continue; }
    if (hasLevels(g) && line.length >= 3 && line.length <= 120) pendingTitle.push(line);
  }
  close();
  for (const g of out) {
    if (!g.subject_id) g.issues.push('Subject not recognised — choose it');
    if (!g.classification) g.issues.push('Summative or formative? Not stated on the page');
    if (!g.date) g.issues.push('No date found');
    if (!hasLevels(g)) g.issues.push('No criterion levels found');
  }
  return out.filter((g) => hasLevels(g));
}

/* ---------------- exams ---------------- */

export interface ExamDraft {
  key: string;
  subject_label: string;
  subject_id: string | null;
  title: string;
  date: string | null;
  start: string | null;
  end: string | null;
  duration_minutes: number | null;
  room: string;
  instructions: string;
  issues: string[];
}

/** Exam timetables: one exam per line (or a date heading followed by exam lines). */
export function parseExamText(text: string, subjects: Pick<Subject, 'id' | 'name'>[], today: string, pref: 'dmy' | 'mdy' | 'ymd' = 'dmy'): ExamDraft[] {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out: ExamDraft[] = [];
  let dayDate: string | null = null;
  let last: ExamDraft | null = null;
  for (const line of lines) {
    const d = findDate(line, today, pref, 'future');
    const ts = times(line);
    const durM = line.match(/\b(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hours?|horas?)\b(?:\s*(\d+)\s*(?:minutes|minutos|mins|min|m)\b)?|\b(\d{2,3})\s*(?:minutes|minutos|mins|min|m)\b/i);
    const duration = durM ? (durM[1] ? Math.round(parseFloat(durM[1].replace(',', '.')) * 60) + (durM[3] ? +durM[3] : 0) : +durM[4]) : null;
    const roomM = line.match(/\b(?:room|aula|sal[oó]n|venue|location|lugar)\s*[:#]?\s*([A-Za-z0-9][\w\-]*(?:\s\d+\b)?)/i);
    const room = roomM?.[1]?.trim() ?? '';
    const stripped = line
      .replace(new RegExp(`\\b(monday|mon|tuesday|tues?|wednesday|wed|thursday|thurs?|thu|friday|fri|saturday|sat|sunday|sun|lunes|lun|martes|mi[eé]rcoles|mi[eé]|jueves|jue|viernes|vie|s[aá]bado|domingo|dom)\\b\\.?,?`, 'gi'), ' ')
      .replace(/\b\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}\b/g, ' ')
      .replace(new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:de\\s+)?${MONTH_RE}\\.?(?:\\s+(?:de\\s+)?20\\d\\d)?`, 'gi'), ' ')
      .replace(new RegExp(`\\b${MONTH_RE}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+20\\d\\d)?`, 'gi'), ' ')
      .replace(TIME_G, ' ').replace(/[-–]\s*(?=\s|$)/g, ' ')
      .replace(/\b(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hours?|horas?)\b(\s*\d+\s*(?:minutes|minutos|mins|min|m)\b)?|\b\d{2,3}\s*(?:minutes|minutos|mins|min|m)\b/gi, ' ')
      .replace(roomM?.[0] ?? '\u0000', ' ')
      .replace(/[|,;()]+/g, ' ').replace(/\s+/g, ' ').trim();
    const subj = matchSubject(stripped.replace(/\b(paper|prueba|exam(en)?|test)\b.*$/i, ''), subjects);
    if (d && !ts.length && stripped.length < 4) { dayDate = d.date; continue; } // a date heading
    const instr = line.match(/^(?:instructions?|instrucciones|note|nota|bring|traer)\s*[:\-–]\s*(.+)$/i);
    if (instr && last) { last.instructions = (last.instructions + ' ' + instr[1]).trim(); continue; }
    if (!ts.length && !d) continue;
    if (subj.score < 0.6 && stripped.length < 3) continue;
    const date = d?.date ?? dayDate;
    const start = ts[0] ?? null;
    let end = ts[1] ?? null;
    if (start && !end && duration) end = minutesToTime(timeToMinutes(start) + duration);
    const dur = duration ?? (start && end ? timeToMinutes(end) - timeToMinutes(start) : null);
    const e: ExamDraft = { key: String(out.length + 1), subject_label: stripped, subject_id: subj.score >= 0.6 ? subj.subject_id : null, title: stripped || 'Exam', date, start, end, duration_minutes: dur && dur > 0 ? dur : null, room, instructions: '', issues: [] };
    if (!e.date) e.issues.push('No date found');
    if (d?.guessedYear) e.issues.push('Year not shown — check the date');
    if (!e.start) e.issues.push('No start time found');
    if (!e.subject_id) e.issues.push('Subject not recognised — choose it');
    out.push(e);
    last = e;
  }
  return out;
}

const titleKey = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * An existing record that looks like the same assessment (same subject, and the same date or the same title).
 * `same` = every level that both have is equal; `diff` lists what would change.
 */
export function matchExisting(g: Pick<GradeDraft, 'subject_id' | 'title' | 'date' | 'levels' | 'max_levels' | 'classification'>, existing: { id: string; subject_id: string; title: string; date: string; levels: Record<string, number | null>; max_levels?: Record<string, number>; classification: string; source?: string }[]): { id: string; same: boolean; diff: string[] } | null {
  if (!g.subject_id) return null;
  const t = titleKey(g.title);
  const cand = existing.filter((a) => a.subject_id === g.subject_id && (a.source ?? 'assessment') === 'assessment' && ((g.date && a.date === g.date) || (t.length > 3 && titleKey(a.title) === t)));
  if (!cand.length) return null;
  const a = cand.sort((x, y) => Number(titleKey(y.title) === t) - Number(titleKey(x.title) === t))[0];
  const diff: string[] = [];
  for (const k of ['A', 'B', 'C', 'D'] as const) {
    const was = a.levels[k] ?? null;
    const now = g.levels[k];
    if (was !== now) diff.push(`${k}: ${was ?? '—'} → ${now ?? '—'}`);
  }
  if (g.date && a.date !== g.date) diff.push(`date: ${a.date} → ${g.date}`);
  if (titleKey(a.title) !== t && g.title) diff.push(`title: “${a.title}” → “${g.title}”`);
  if (g.classification && a.classification !== g.classification) diff.push(`${a.classification} → ${g.classification}`);
  return { id: a.id, same: diff.length === 0, diff };
}
