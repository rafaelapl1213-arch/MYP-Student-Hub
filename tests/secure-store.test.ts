import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SecureStore, type Encryptor } from '../electron/secure';

/**
 * SIMULATED Keychain: a fake encryptor whose behaviour we control (allow / deny / locked / unavailable). The real
 * macOS Keychain prompt cannot run on Linux CI; what is tested here is everything the app does around it.
 */
class FakeKeychain implements Encryptor {
  allowEncrypt = true;
  allowDecrypt = true;
  isAvailable = true;
  calls = 0;
  async available() {
    return this.isAvailable;
  }
  async encrypt(t: string) {
    this.calls++;
    if (!this.allowEncrypt) throw new Error('Error while encrypting the text provided to safeStorage.encryptStringAsync');
    return Buffer.from('ENC:' + Buffer.from(t).toString('base64'));
  }
  async decrypt(b: Buffer) {
    if (!this.allowDecrypt) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync');
    const s = b.toString();
    if (!s.startsWith('ENC:')) throw new Error('bad ciphertext');
    return Buffer.from(s.slice(4), 'base64').toString();
  }
}

let dir: string, file: string, kc: FakeKeychain;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myp-secure-'));
  file = path.join(dir, 'secure-store.bin');
  kc = new FakeKeychain();
});
const reopen = () => new SecureStore(file, kc);

describe('SecureStore (simulated Keychain)', () => {
  it('persists encrypted secrets across restarts when the Keychain allows it; never in plain text', async () => {
    const s = reopen();
    await s.set('sb:session', 'token-123');
    await s.set('ai_cloud_key', 'k');
    expect(s.state).toBe('ok');
    expect(fs.readFileSync(file, 'utf8')).not.toContain('token-123');
    expect(await reopen().get('sb:session')).toBe('token-123');
  });

  it('a denied or cancelled Keychain prompt keeps the session in memory only and says so; nothing is written', async () => {
    kc.allowEncrypt = false;
    const s = reopen();
    await s.set('sb:session', 'token-123');
    expect(s.state).toBe('memory');
    expect(s.persistent).toBe(false);
    expect(s.message).toMatch(/in memory|until you quit/i);
    expect(await s.get('sb:session')).toBe('token-123');
    expect(fs.existsSync(file)).toBe(false);
  });

  it('retry after the student allows access saves what was kept in memory', async () => {
    kc.allowEncrypt = false;
    const s = reopen();
    await s.set('sb:session', 'token-123');
    kc.allowEncrypt = true;
    expect((await s.retry()).state).toBe('ok');
    expect(await reopen().get('sb:session')).toBe('token-123');
  });

  it('an undecryptable credential file is never overwritten, and existing credentials are preserved', async () => {
    const first = reopen();
    await first.set('ai_cloud_key', 'precious');
    const before = fs.readFileSync(file);
    kc.allowDecrypt = false; // e.g. new unsigned build, locked Keychain, or "Deny"
    const s = reopen();
    expect(await s.get('ai_cloud_key')).toBeNull();
    expect(s.state).toBe('locked');
    await s.set('sb:session', 'new-session');
    expect(fs.readFileSync(file).equals(before)).toBe(true);
    // Access allowed again: the old file opens, nothing was lost, and the new session is merged in.
    kc.allowDecrypt = true;
    expect((await s.retry()).state).toBe('ok');
    const after = reopen();
    expect(await after.get('ai_cloud_key')).toBe('precious');
    expect(await after.get('sb:session')).toBe('new-session');
  });

  it('sign-out can never restore an old session, even when the Keychain refuses the rewrite', async () => {
    const s = reopen();
    await s.set('sb:session', 'old-session');
    await s.set('ai_cloud_key', 'keep-me');
    kc.allowEncrypt = false;
    await s.clear('sb:');
    expect(await s.get('sb:session')).toBeNull();
    // The encrypted file still holds the old session (it could not be rewritten) …
    kc.allowEncrypt = true;
    const raw = Buffer.from(fs.readFileSync(file, 'utf8').slice(4), 'base64').toString();
    expect(raw).toContain('old-session');
    // … but the next launch removes it, keeps the other secrets, and rewrites the file.
    const next = reopen();
    expect(await next.get('sb:session')).toBeNull();
    expect(await next.get('ai_cloud_key')).toBe('keep-me');
    expect(fs.existsSync(file + '.revoked.json')).toBe(false);
    expect(Buffer.from(fs.readFileSync(file, 'utf8').slice(4), 'base64').toString()).not.toContain('old-session');
  });

  it('sign-out while the file is locked, then a later sign-in: the new session survives, the old one never returns', async () => {
    const s = reopen();
    await s.set('sb:session', 'A');
    kc.allowDecrypt = false;
    kc.allowEncrypt = false;
    const locked = reopen();
    await locked.clear('sb:');
    await locked.set('sb:session', 'B');
    kc.allowDecrypt = true;
    kc.allowEncrypt = true;
    await locked.retry();
    expect(await reopen().get('sb:session')).toBe('B');
    // And with nothing new signed in, a later launch has no session at all.
    await locked.clear('sb:');
    expect(await reopen().get('sb:session')).toBeNull();
  });

  it('no encryption available: memory only, clear message, nothing on disk', async () => {
    kc.isAvailable = false;
    const s = reopen();
    await s.set('sb:session', 'x');
    expect(s.state).toBe('unavailable');
    expect(s.message).toMatch(/in memory only/);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('concurrent writes are serialised (no lost update)', async () => {
    const s = reopen();
    await Promise.all(Array.from({ length: 20 }, (_, i) => s.set('k' + i, String(i))));
    const r = reopen();
    for (let i = 0; i < 20; i++) expect(await r.get('k' + i)).toBe(String(i));
  });

  it('the revocations file holds no secrets', async () => {
    const s = reopen();
    await s.set('sb:session', 'secret-token');
    kc.allowEncrypt = false;
    await s.clear('sb:');
    const rev = fs.readFileSync(file + '.revoked.json', 'utf8');
    expect(rev).not.toContain('secret-token');
    expect(JSON.parse(rev)[0].prefix).toBe('sb:');
  });
});
