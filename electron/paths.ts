import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

/** All persistent data lives in ~/Library/Application Support/MYP Student Hub (never in the app bundle or a temp folder). */
export function dataDir(): string {
  const d = process.env.MYP_DATA_DIR || app.getPath('userData');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
export const dbFile = () => path.join(dataDir(), 'myp-student-hub.sqlite');
export function resourcesDir() {
  const d = path.join(dataDir(), 'Resources');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
export function backupsDir() {
  const d = path.join(dataDir(), 'Backups');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
/** Resolve a stored file name inside a base folder, refusing anything that escapes it. */
export function safeJoin(base: string, name: string): string {
  const p = path.resolve(base, name);
  if (!p.startsWith(path.resolve(base) + path.sep)) throw new Error('Invalid path');
  return p;
}
export function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
/** A file path that does not exist yet (never overwrites). */
export function uniquePath(dir: string, base: string, ext: string) {
  let p = path.join(dir, `${base}${ext}`);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${base}-${i}${ext}`);
  return p;
}
