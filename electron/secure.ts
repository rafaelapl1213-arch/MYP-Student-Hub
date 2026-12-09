import fs from 'node:fs';
import { atomicWrite } from './db';

/**
 * Small encrypted key/value store for secrets (account session, optional AI key), encrypted with Electron safeStorage
 * (key held by the macOS Keychain).
 *
 * 2.2.2 rework of the "safeStorage.encryptStringAsync failed" problem. Why it fails: the Keychain item that holds the
 * encryption key belongs to the app's code signature. An unsigned or ad-hoc-signed build (every build is a "new app"),
 * a Keychain that is locked, or a student who clicks "Deny" / cancels the Keychain prompt all make the Keychain refuse,
 * and safeStorage then rejects. None of that is recoverable by the app itself, so the store now:
 *  - never writes secrets in plain text and never silently overwrites a credential file it could not decrypt: that
 *    file is left exactly as it is (it may open again after the student allows access, or with a correctly signed app);
 *  - falls back to keeping secrets in memory only, and says so (state + message), until the student retries;
 *  - retries on request (retry()) and also on the next write, merging what happened in memory meanwhile;
 *  - records sign-outs in a small plain "revocations" file (key prefixes + time, no secrets), so a session saved on
 *    disk before a sign-out can never come back, even if the encrypted file could not be rewritten at sign-out.
 */
export interface Encryptor {
  available(): Promise<boolean>;
  encrypt(text: string): Promise<Buffer>;
  decrypt(buf: Buffer): Promise<string>;
}
export type SecureState = 'ok' | 'memory' | 'locked' | 'unavailable';

const electronEncryptor = (): Encryptor => {
  // Loaded lazily so unit tests can run without Electron.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { safeStorage } = require('electron') as typeof import('electron');
  return {
    available: () => safeStorage.isAsyncEncryptionAvailable(),
    encrypt: (t) => safeStorage.encryptStringAsync(t),
    decrypt: async (b) => (await safeStorage.decryptStringAsync(b)).result,
  };
};

export const SECURE_MESSAGES: Record<SecureState, string> = {
  ok: 'Your sign-in is stored encrypted with your Mac’s Keychain.',
  memory: 'Your Mac’s Keychain did not let Student Hub save your sign-in (access was denied, cancelled or the Keychain is locked). You stay signed in until you quit; after that you will need to sign in again. Nothing was written unencrypted.',
  locked: 'Student Hub could not open its saved sign-in with your Mac’s Keychain. The saved file was kept unchanged. Allow access when macOS asks, then choose Try again — or sign in again.',
  unavailable: 'Encryption with your Mac’s Keychain is not available, so your sign-in is kept in memory only and you will need to sign in again after quitting.',
};

export class SecureStore {
  private cache: Record<string, string> = {};
  private loaded = false;
  private queue: Promise<unknown> = Promise.resolve();
  /** Keys set or removed while the file could not be written; applied when it can. */
  private pendingSet = new Map<string, string>();
  private pendingRemovePrefixes: string[] = [];
  state: SecureState = 'ok';
  lastError = '';

  constructor(private file: string, private enc: Encryptor = electronEncryptor()) {}

  get persistent() {
    return this.state === 'ok';
  }
  get message() {
    return SECURE_MESSAGES[this.state];
  }
  private get revocationsFile() {
    return this.file + '.revoked.json';
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => {});
    return p;
  }

  private readRevocations(): { prefix: string; at: string }[] {
    try {
      const r = JSON.parse(fs.readFileSync(this.revocationsFile, 'utf8'));
      return Array.isArray(r) ? r.filter((x) => typeof x?.prefix === 'string') : [];
    } catch {
      return [];
    }
  }
  private addRevocation(prefix: string) {
    const list = this.readRevocations().filter((x) => x.prefix !== prefix);
    list.push({ prefix, at: new Date().toISOString() });
    atomicWrite(this.revocationsFile, Buffer.from(JSON.stringify(list)));
  }

  /** Read and decrypt the file (if any). Returns null when it exists but cannot be decrypted. */
  private async readDisk(): Promise<Record<string, string> | null> {
    if (!fs.existsSync(this.file)) return {};
    try {
      const parsed = JSON.parse(await this.enc.decrypt(fs.readFileSync(this.file)));
      if (!parsed || typeof parsed !== 'object') throw new Error('unexpected content');
      return parsed;
    } catch (e: any) {
      this.lastError = String(e?.message ?? e);
      return null;
    }
  }

  /** Try to (re)open the file and bring disk, memory and sign-outs together. Never destroys an unreadable file. */
  private async sync(): Promise<void> {
    let available = false;
    try {
      available = await this.enc.available();
    } catch (e: any) {
      this.lastError = String(e?.message ?? e);
    }
    if (!available) {
      this.state = 'unavailable';
      return;
    }
    const disk = await this.readDisk();
    if (disk === null) {
      this.state = 'locked'; // keep the file untouched; secrets stay in memory
      return;
    }
    // Disk is the base; sign-outs recorded since then remove keys; changes made in memory this session win.
    const merged: Record<string, string> = { ...disk };
    const revoked = this.readRevocations().map((x) => x.prefix).concat(this.pendingRemovePrefixes);
    for (const k of Object.keys(merged)) if (revoked.some((p) => k.startsWith(p))) delete merged[k];
    for (const [k, v] of this.pendingSet) merged[k] = v;
    for (const [k, v] of Object.entries(this.cache)) merged[k] = v;
    for (const p of this.pendingRemovePrefixes) for (const k of Object.keys(merged)) if (k.startsWith(p) && !(k in this.cache)) delete merged[k];
    const needsWrite = revoked.length > 0 || this.pendingSet.size > 0 || JSON.stringify(merged) !== JSON.stringify(disk);
    this.cache = merged;
    if (!needsWrite) {
      this.state = 'ok';
      return;
    }
    await this.write();
  }

  private async write(): Promise<void> {
    let buf: Buffer;
    try {
      buf = await this.enc.encrypt(JSON.stringify(this.cache));
    } catch (e: any) {
      this.lastError = String(e?.message ?? e);
      this.state = 'memory';
      console.warn('Secure storage: the Keychain refused encryption; keeping secrets in memory only.', this.lastError);
      return;
    }
    atomicWrite(this.file, buf);
    this.state = 'ok';
    this.pendingSet.clear();
    this.pendingRemovePrefixes = [];
    try {
      fs.rmSync(this.revocationsFile, { force: true });
    } catch {
      /* the revocations stay; they are re-applied (harmlessly) next time */
    }
  }

  private async ensure() {
    if (this.loaded) return;
    this.loaded = true;
    await this.sync();
  }

  get(key: string) {
    return this.serial(async () => {
      await this.ensure();
      return this.cache[key] ?? null;
    });
  }
  set(key: string, value: string) {
    return this.serial(async () => {
      await this.ensure();
      this.cache[key] = value;
      if (this.state === 'ok') await this.write();
      else {
        this.pendingSet.set(key, value);
        await this.sync(); // the student may have allowed access since; otherwise stays in memory
      }
      if (this.state !== 'ok') this.pendingSet.set(key, value);
    });
  }
  remove(key: string) {
    return this.clear(key, true);
  }
  /** Remove every key starting with prefix (or exactly `prefix` when exact). Sign-out uses this. */
  clear(prefix = '', exact = false) {
    return this.serial(async () => {
      await this.ensure();
      for (const k of Object.keys(this.cache)) if (exact ? k === prefix : k.startsWith(prefix)) delete this.cache[k];
      for (const k of [...this.pendingSet.keys()]) if (exact ? k === prefix : k.startsWith(prefix)) this.pendingSet.delete(k);
      if (this.state === 'ok') await this.write();
      if (this.state !== 'ok') {
        // The encrypted file may still hold the old value: record the removal so it is never restored.
        this.pendingRemovePrefixes.push(prefix);
        if (fs.existsSync(this.file)) this.addRevocation(prefix);
      }
    });
  }
  /** Ask the Keychain again (after the student allowed access). Returns the new state. */
  retry() {
    return this.serial(async () => {
      this.loaded = true;
      await this.sync();
      return this.status();
    });
  }
  status() {
    return { state: this.state, persistent: this.persistent, message: this.message };
  }
}
