import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import type { AppDatabase } from './db';
import { loadSql, atomicWrite } from './db';
import { AppDatabase as Core } from '../shared/db-core';
import { TABLE_NAMES } from '../shared/schema';

/**
 * Portable full backup (.mypbackup = zip): the SQLite database, every attachment, settings (without account
 * credentials) and a JSON export, plus a manifest with SHA-256 checksums so the archive can be verified before restore.
 */
export const ARCHIVE_KIND = 'myp-student-hub/full-backup';
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const COMPRESSED = /\.(pdf|png|jpe?g|webp|heic|gif|zip|docx|xlsx|pptx|mp3|m4a|mp4|mov)$/i;

export interface ArchiveManifest {
  kind: typeof ARCHIVE_KIND;
  app_version: string;
  schema_version: number;
  created_at: string;
  counts: Record<string, number>;
  files: Record<string, string>;
  includes_attachments: boolean;
}

export function createArchive(db: AppDatabase, resourcesDir: string, outFile: string, appVersion: string, opts: { attachments?: boolean; settingsOnly?: boolean } = {}) {
  const files: Record<string, Uint8Array> = {};
  const s: any = db.getSettings();
  const safeSettings = { ...s, sync: { ...s.sync, anon_key: '', linked_user_id: null, linked_email: null, enabled: false } };
  files['settings.json'] = strToU8(JSON.stringify(safeSettings, null, 1));
  if (!opts.settingsOnly) {
    files['database.sqlite'] = db.exportBytes();
    files['export.json'] = strToU8(JSON.stringify(db.exportAll()));
    if (opts.attachments !== false && fs.existsSync(resourcesDir))
      for (const name of fs.readdirSync(resourcesDir)) {
        const p = path.join(resourcesDir, name);
        if (fs.statSync(p).isFile()) files['Resources/' + name] = new Uint8Array(fs.readFileSync(p));
      }
  }
  const manifest: ArchiveManifest = {
    kind: ARCHIVE_KIND,
    app_version: appVersion,
    schema_version: db.schemaVersion,
    created_at: new Date().toISOString(),
    counts: opts.settingsOnly ? {} : db.counts(),
    files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha(v)])),
    includes_attachments: opts.attachments !== false && !opts.settingsOnly,
  };
  const zipInput: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  for (const [k, v] of Object.entries(files)) zipInput[k] = [v, { level: COMPRESSED.test(k) ? 0 : 6 }];
  zipInput['manifest.json'] = [strToU8(JSON.stringify(manifest, null, 1)), { level: 6 }];
  const zip = zipSync(zipInput as any);
  atomicWrite(outFile, zip);
  const v = verifyArchiveBytes(new Uint8Array(fs.readFileSync(outFile)));
  return v.then((r) => {
    if (!r.ok) {
      fs.unlinkSync(outFile);
      throw new Error('Backup verification failed: ' + r.errors.join('; '));
    }
    return { file: outFile, manifest };
  });
}

/** Attachments only (for "Export all attachments"). */
export function exportAttachments(resourcesDir: string, outFile: string) {
  const input: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  if (fs.existsSync(resourcesDir)) for (const n of fs.readdirSync(resourcesDir)) input[n] = [new Uint8Array(fs.readFileSync(path.join(resourcesDir, n))), { level: COMPRESSED.test(n) ? 0 : 6 }];
  atomicWrite(outFile, zipSync(input as any));
  return Object.keys(input).length;
}

export interface ArchivePreview {
  ok: boolean;
  errors: string[];
  manifest: ArchiveManifest | null;
  counts: Record<string, number>;
  attachments: number;
}

export async function verifyArchiveBytes(bytes: Uint8Array): Promise<ArchivePreview> {
  const errors: string[] = [];
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    return { ok: false, errors: ['Not a valid backup archive.'], manifest: null, counts: {}, attachments: 0 };
  }
  let manifest: ArchiveManifest | null = null;
  try {
    manifest = JSON.parse(strFromU8(entries['manifest.json']));
  } catch {
    errors.push('Missing manifest.');
  }
  if (manifest && manifest.kind !== ARCHIVE_KIND) errors.push('This file is not an MYP Student Hub backup.');
  if (manifest) {
    for (const [name, hash] of Object.entries(manifest.files)) {
      if (!entries[name]) errors.push(`Missing file in archive: ${name}`);
      else if (sha(entries[name]) !== hash) errors.push(`Checksum mismatch: ${name} (the archive is damaged or was modified)`);
    }
  }
  let counts: Record<string, number> = {};
  if (entries['database.sqlite']) {
    const SQL = await loadSql();
    if (!Core.integrityOk(SQL, entries['database.sqlite'])) errors.push('The database inside the backup failed its integrity check.');
    else {
      const d = new SQL.Database(entries['database.sqlite']);
      for (const t of TABLE_NAMES) {
        try {
          counts[t] = Number(d.exec(`SELECT COUNT(*) FROM "${t}"`)[0]?.values[0][0] ?? 0);
        } catch {
          /* table from a later schema */
        }
      }
      d.close();
    }
  }
  return { ok: !errors.length, errors, manifest, counts, attachments: Object.keys(entries).filter((k) => k.startsWith('Resources/')).length };
}

/**
 * Restore: the current data is first saved as a verified safety archive; then the database file is replaced and missing
 * attachments are written (existing files are never overwritten). The caller relaunches the app afterwards.
 */
export async function restoreArchive(file: string, dbFile: string, resourcesDir: string) {
  const bytes = new Uint8Array(fs.readFileSync(file));
  const preview = await verifyArchiveBytes(bytes);
  if (!preview.ok) throw new Error(preview.errors.join('; '));
  const entries = unzipSync(bytes);
  if (entries['database.sqlite']) atomicWrite(dbFile, entries['database.sqlite']);
  fs.mkdirSync(resourcesDir, { recursive: true });
  let written = 0;
  for (const [name, data] of Object.entries(entries)) {
    if (!name.startsWith('Resources/')) continue;
    const base = path.basename(name);
    if (!base || base.startsWith('.')) continue;
    const target = path.join(resourcesDir, base);
    if (!path.resolve(target).startsWith(path.resolve(resourcesDir) + path.sep)) continue;
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, data, { mode: 0o600 });
      written++;
    }
  }
  return { preview, attachmentsWritten: written };
}
