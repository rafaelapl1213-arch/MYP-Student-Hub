import { addDays, weekday, pad } from './dates';

/**
 * Deterministic natural-language date parsing (English + Spanish basics). Always returns the resolved date so the UI
 * can show it before saving; returns `ambiguous` instead of guessing (e.g. "12/10" without a date-format preference).
 */
export type DateFormatPref = 'dmy' | 'mdy' | 'ymd';
export interface ParsedDate {
  date: string | null;
  time: string | null;
  ambiguous?: { options: string[]; reason: string };
  error?: string;
}

const DAYS: Record<string, number> = { sunday: 0, sun: 0, domingo: 0, monday: 1, mon: 1, lunes: 1, tuesday: 2, tue: 2, tues: 2, martes: 2, wednesday: 3, wed: 3, 'miércoles': 3, miercoles: 3, thursday: 4, thu: 4, thur: 4, thurs: 4, jueves: 4, friday: 5, fri: 5, viernes: 5, saturday: 6, sat: 6, 'sábado': 6, sabado: 6 };
const MONTHS: Record<string, number> = { january: 1, jan: 1, enero: 1, february: 2, feb: 2, febrero: 2, march: 3, mar: 3, marzo: 3, april: 4, apr: 4, abril: 4, may: 5, mayo: 5, june: 6, jun: 6, junio: 6, july: 7, jul: 7, julio: 7, august: 8, aug: 8, agosto: 8, september: 9, sep: 9, sept: 9, septiembre: 9, october: 10, oct: 10, octubre: 10, november: 11, nov: 11, noviembre: 11, december: 12, dec: 12, diciembre: 12 };
const NUMS: Record<string, number> = { one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fourteen: 14, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5 };

const valid = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** Next occurrence of a month/day on or after today (this year or next). */
function nextMonthDay(today: string, m: number, d: number): string | null {
  const y = +today.slice(0, 4);
  for (let yy = y; yy <= y + 4; yy++) if (valid(yy, m, d) && iso(yy, m, d) >= today) return iso(yy, m, d);
  return null;
}

function parseTime(s: string): { time: string | null; rest: string; error?: string } {
  const m = s.match(/\b(?:at|a las|@)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*$/i);
  const hasMeridiem = !!m?.[3];
  const hasColon = !!m?.[2];
  const hasAt = /\b(at|a las|@)\s*\d/i.test(s);
  if (!m || (!hasMeridiem && !hasColon && !hasAt)) {
    if (/\bnoon|mediod[ií]a\b/i.test(s)) return { time: '12:00', rest: s.replace(/\b(at\s+)?noon|mediod[ií]a\b/i, '').trim() };
    return { time: null, rest: s };
  }
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  const mer = m[3]?.toLowerCase().replace(/\./g, '');
  if (min > 59 || h > 23 || (mer && (h < 1 || h > 12))) return { time: null, rest: s, error: 'That time does not exist.' };
  if (mer === 'pm' && h < 12) h += 12;
  if (mer === 'am' && h === 12) h = 0;
  return { time: `${pad(h)}:${pad(min)}`, rest: s.slice(0, m.index).trim() };
}

export function parseNaturalDate(input: string, today: string, pref: DateFormatPref | null = null): ParsedDate {
  let s = input.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[,]/g, '');
  if (!s) return { date: null, time: null, error: 'Type a date, e.g. “Friday” or “tomorrow at 8 am”.' };
  const t = parseTime(s);
  if (t.error) return { date: null, time: null, error: t.error };
  s = t.rest.replace(/\b(on|el|the)\b/g, '').trim();
  const out = (date: string | null): ParsedDate => (date ? { date, time: t.time } : { date: null, time: t.time, error: 'Could not understand that date.' });

  if (!s) return out(today);
  if (/^(today|hoy|tonight|esta noche)$/.test(s)) return out(today);
  if (/^(tomorrow|tmrw|tmr|mañana|manana)$/.test(s)) return out(addDays(today, 1));
  if (/^(day after tomorrow|pasado mañana|pasado manana)$/.test(s)) return out(addDays(today, 2));
  if (/^(next week|la próxima semana|la proxima semana|la semana que viene)$/.test(s)) return out(addDays(today, 7));
  let m = s.match(/^(?:in|en|dentro de) (\d+|[a-z]+) (day|days|día|días|dia|dias|week|weeks|semana|semanas)$/);
  if (m) {
    const n = /^\d+$/.test(m[1]) ? +m[1] : NUMS[m[1]];
    if (!n || n > 3650) return out(null);
    return out(addDays(today, /week|semana/.test(m[2]) ? n * 7 : n));
  }
  if (/^(in a fortnight|in two weeks)$/.test(s)) return out(addDays(today, 14));
  m = s.match(/^(this|next|este|el próximo|el proximo|próximo|proximo)? ?([a-záéíóú]+)( next week)?$/);
  if (m && DAYS[m[2]] !== undefined) {
    const target = DAYS[m[2]];
    const cur = weekday(today);
    const qualifier = m[1] ?? '';
    let diff: number;
    if (m[3]) {
      // "<day> next week": that weekday in the calendar week after this one (weeks start Monday).
      const toNextMonday = ((1 - cur + 7) % 7) || 7;
      diff = toNextMonday + ((target + 6) % 7);
    } else if (/next|próximo|proximo/.test(qualifier)) diff = ((target - cur + 7) % 7) || 7; // first one strictly after today
    else diff = (target - cur + 7) % 7; // "Friday"/"this Friday": the coming one, today included
    return out(addDays(today, diff));
  }
  // "december 10", "10 december", "10 de diciembre", optional year
  m = s.match(/^([a-záéíóú]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/) ?? null;
  if (m && MONTHS[m[1]]) {
    const d = +m[2];
    const mo = MONTHS[m[1]];
    if (m[3]) return out(valid(+m[3], mo, d) ? iso(+m[3], mo, d) : null);
    return out(nextMonthDay(today, mo, d));
  }
  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)? (?:de )?([a-záéíóú]+)(?: (?:de )?(\d{4}))?$/);
  if (m && MONTHS[m[2]]) {
    const d = +m[1];
    const mo = MONTHS[m[2]];
    if (m[3]) return out(valid(+m[3], mo, d) ? iso(+m[3], mo, d) : null);
    return out(nextMonthDay(today, mo, d));
  }
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return out(valid(+m[1], +m[2], +m[3]) ? iso(+m[1], +m[2], +m[3]) : null);
  // Numeric day/month: ambiguous unless the student set a format or only one reading is valid.
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null;
    const make = (d: number, mo: number) => (y ? (valid(y, mo, d) ? iso(y, mo, d) : null) : valid(2000, mo, d) ? nextMonthDay(today, mo, d) : null);
    const dmy = make(a, b);
    const mdy = make(b, a);
    if (pref === 'dmy') return out(dmy);
    if (pref === 'mdy') return out(mdy);
    if (dmy && mdy && dmy !== mdy) return { date: null, time: t.time, ambiguous: { options: [dmy, mdy], reason: `“${input.trim()}” could be day/month or month/day.` } };
    return out(dmy ?? mdy);
  }
  return out(null);
}

/** Quick options shown above every date field. */
export function quickDates(today: string) {
  const wd = weekday(today);
  const fri = addDays(today, (5 - wd + 7) % 7 || 0);
  const nextMon = addDays(today, ((1 - wd + 7) % 7) || 7);
  return [
    { label: 'Today', date: today },
    { label: 'Tomorrow', date: addDays(today, 1) },
    { label: wd === 5 ? 'Today (Fri)' : 'This Friday', date: fri },
    { label: 'Next Monday', date: nextMon },
    { label: 'Next week', date: addDays(today, 7) },
    { label: 'In 2 weeks', date: addDays(today, 14) },
  ];
}
