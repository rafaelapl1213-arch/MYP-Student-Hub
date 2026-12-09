import { SCHEMAS, TABLE_NAMES, settingsSchema, type TableName } from './schema';

export const BACKUP_APP = 'myp-student-hub';
export const BACKUP_FORMAT = 1;

export interface BackupFile {
  app: typeof BACKUP_APP;
  format: number;
  schema_version: number;
  exported_at: string;
  checksum: string;
  settings: unknown;
  data: Partial<Record<TableName, unknown[]>>;
}

/** cyrb53 — small, fast, non-cryptographic hash; used only to detect accidental corruption. */
export function checksum(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed,
    h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

export function buildBackup(data: Partial<Record<TableName, unknown[]>>, settings: unknown, schemaVersion: number, now = new Date()): BackupFile {
  const body = JSON.stringify({ data, settings });
  return { app: BACKUP_APP, format: BACKUP_FORMAT, schema_version: schemaVersion, exported_at: now.toISOString(), checksum: checksum(body), settings, data };
}

export interface BackupValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  counts: Partial<Record<TableName, number>>;
  exported_at?: string;
}

export function validateBackup(obj: any): BackupValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const counts: Partial<Record<TableName, number>> = {};
  if (!obj || typeof obj !== 'object') return { ok: false, errors: ['Not a JSON object'], warnings, counts };
  if (obj.app !== BACKUP_APP) errors.push('This file was not created by MYP Student Hub.');
  if (typeof obj.format !== 'number' || obj.format > BACKUP_FORMAT) errors.push(`Unsupported backup format ${obj.format}.`);
  if (!obj.data || typeof obj.data !== 'object') errors.push('Backup contains no data section.');
  if (errors.length) return { ok: false, errors, warnings, counts };
  const body = JSON.stringify({ data: obj.data, settings: obj.settings });
  if (checksum(body) !== obj.checksum) errors.push('Checksum mismatch — the file has been modified or is corrupted.');
  for (const key of Object.keys(obj.data)) if (!TABLE_NAMES.includes(key as TableName)) warnings.push(`Ignoring unknown section “${key}”.`);
  for (const t of TABLE_NAMES) {
    const rows = obj.data[t];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) {
      errors.push(`Section ${t} is not a list.`);
      continue;
    }
    counts[t] = rows.length;
    const ids = new Set<string>();
    rows.forEach((r: unknown, i: number) => {
      const res = SCHEMAS[t].safeParse(r);
      if (!res.success) errors.push(`${t}[${i}]: ${res.error.issues[0]?.path.join('.')} ${res.error.issues[0]?.message}`);
      else if (ids.has((res.data as any).id)) errors.push(`${t}: duplicate id ${(res.data as any).id}`);
      else ids.add((res.data as any).id);
    });
  }
  if (obj.settings !== undefined && !settingsSchema.safeParse(obj.settings).success) warnings.push('Settings in the backup are invalid and will be ignored.');
  return { ok: errors.length === 0, errors: errors.slice(0, 50), warnings, counts, exported_at: obj.exported_at };
}

/** CSV with RFC 4180 quoting; formula-like cells are prefixed to prevent spreadsheet injection. */
export function toCsv(rows: Record<string, unknown>[], columns?: string[]): string {
  const cols = columns ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n') + '\r\n';
}
