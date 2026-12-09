import { wallToUtc, toWall, zonedToUtc, isValidTimeZone, addDays } from './dates';

export interface IcsItem {
  uid: string;
  title: string;
  start: string; // wall
  end: string; // wall
  allDay?: boolean;
  description?: string;
  location?: string;
  weekly?: boolean;
  until?: string | null;
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\;');
const unesc = (s: string) => s.replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\;/g, ';').replace(/\\\\/g, '\\');
const utcStamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    out.push(rest.slice(0, 74));
    rest = ' ' + rest.slice(74);
  }
  out.push(rest);
  return out.join('\r\n');
}

export function exportIcs(items: IcsItem[], tz: string, now = Date.now()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MYP Student Hub//EN', 'CALSCALE:GREGORIAN'];
  for (const it of items) {
    lines.push('BEGIN:VEVENT', `UID:${it.uid}@myp-student-hub`, `DTSTAMP:${utcStamp(now)}`);
    if (it.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${it.start.slice(0, 10).replace(/-/g, '')}`);
      lines.push(`DTEND;VALUE=DATE:${addDays(it.end.slice(0, 10), it.end.slice(0, 10) === it.start.slice(0, 10) ? 1 : 0).replace(/-/g, '')}`);
    } else {
      lines.push(`DTSTART:${utcStamp(wallToUtc(it.start, tz))}`, `DTEND:${utcStamp(wallToUtc(it.end, tz))}`);
    }
    lines.push(`SUMMARY:${esc(it.title)}`);
    if (it.description) lines.push(`DESCRIPTION:${esc(it.description)}`);
    if (it.location) lines.push(`LOCATION:${esc(it.location)}`);
    if (it.weekly) lines.push(`RRULE:FREQ=WEEKLY${it.until ? ';UNTIL=' + it.until.replace(/-/g, '') + 'T235959Z' : ''}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

function parseDt(value: string, params: Record<string, string>, tz: string): { wall: string; allDay: boolean } | null {
  if (params.VALUE === 'DATE' || /^\d{8}$/.test(value)) {
    const d = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
    return { wall: `${d}T00:00`, allDay: true };
  }
  const m = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  const time = `${m[4]}:${m[5]}`;
  if (m[7]) return { wall: toWall(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)), tz), allDay: false };
  const srcTz = params.TZID && isValidTimeZone(params.TZID) ? params.TZID : tz;
  if (srcTz === tz) return { wall: `${date}T${time}`, allDay: false };
  return { wall: toWall(zonedToUtc(date, time, srcTz), tz), allDay: false };
}

/** Parse VEVENTs from an .ics file into wall times in the student's time zone. Unsupported properties are ignored. */
export function parseIcs(text: string, tz: string): { items: IcsItem[]; skipped: number } {
  const raw = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const items: IcsItem[] = [];
  let skipped = 0;
  let cur: Record<string, { value: string; params: Record<string, string> }> | null = null;
  for (const line of raw) {
    if (line === 'BEGIN:VEVENT') {
      cur = {};
      continue;
    }
    if (line === 'END:VEVENT') {
      if (cur) {
        const st = cur.DTSTART ? parseDt(cur.DTSTART.value, cur.DTSTART.params, tz) : null;
        if (!st) skipped++;
        else {
          const en = cur.DTEND ? parseDt(cur.DTEND.value, cur.DTEND.params, tz) : null;
          let end = en?.wall ?? st.wall;
          if (st.allDay && en) end = `${addDays(en.wall.slice(0, 10), -1)}T23:59`;
          if (st.allDay && !en) end = `${st.wall.slice(0, 10)}T23:59`;
          if (!st.allDay && !en) end = st.wall;
          const rrule = cur.RRULE?.value ?? '';
          const until = rrule.match(/UNTIL=(\d{8})/)?.[1];
          items.push({
            uid: cur.UID?.value ?? `${st.wall}-${items.length}`,
            title: unesc(cur.SUMMARY?.value ?? 'Untitled event').slice(0, 200),
            start: st.wall,
            end: end < st.wall ? st.wall : end,
            allDay: st.allDay,
            description: unesc(cur.DESCRIPTION?.value ?? '').slice(0, 5000),
            location: unesc(cur.LOCATION?.value ?? '').slice(0, 200),
            weekly: /FREQ=WEEKLY/.test(rrule),
            until: until ? `${until.slice(0, 4)}-${until.slice(4, 6)}-${until.slice(6, 8)}` : null,
          });
        }
      }
      cur = null;
      continue;
    }
    if (!cur) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const [nameAndParams, value] = [line.slice(0, idx), line.slice(idx + 1)];
    const [name, ...ps] = nameAndParams.split(';');
    const params: Record<string, string> = {};
    for (const p of ps) {
      const [k, v] = p.split('=');
      if (k && v) params[k.toUpperCase()] = v.replace(/^"|"$/g, '');
    }
    cur[name.toUpperCase()] = { value, params };
  }
  return { items, skipped };
}
