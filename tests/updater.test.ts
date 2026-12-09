import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkManifest, compareVersions, pickFile, isReleaseAssetUrl, type UpdateManifest } from '../shared/update-manifest';
import { checkForUpdate, downloadInstaller } from '../electron/updater';

const REPO = 'student/myp-student-hub';
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const other = crypto.generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const installer = crypto.randomBytes(300_000);
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const manifest = (p: Partial<UpdateManifest> = {}): UpdateManifest => ({
  schema: 1, app: 'myp-student-hub', version: '2.3.0', released: '2027-01-10', notes: 'New things',
  files: [{ name: 'MYP-Student-Hub-2.3.0-arm64.dmg', arch: 'arm64', size: installer.byteLength, sha256: sha(installer) }, { name: 'MYP-Student-Hub-2.3.0-x64.dmg', arch: 'x64', size: 10, sha256: 'a'.repeat(64) }],
  ...p,
});
const sign = (raw: Buffer, key = privateKey) => crypto.sign(null, raw, key).toString('base64');
const verify = (d: Uint8Array, s: Uint8Array) => crypto.verify(null, d, publicKey, s);

/** A pretend GitHub: the API, release download URLs that redirect to the CDN, and the CDN. */
function github(files: Record<string, Buffer | string>, tag = 'v2.3.0', opts: { evilRedirect?: boolean } = {}) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const u = new URL(url);
    if (u.hostname === 'api.github.com') {
      return new Response(JSON.stringify({ tag_name: tag, html_url: `https://github.com/${REPO}/releases/tag/${tag}`, assets: Object.keys(files).map((n) => ({ name: n, browser_download_url: `https://github.com/${REPO}/releases/download/${tag}/${n}` })) }), { status: 200 });
    }
    if (u.hostname === 'github.com') {
      const name = u.pathname.split('/').pop()!;
      return new Response(null, { status: 302, headers: { location: opts.evilRedirect ? `https://evil.example/${name}` : `https://objects.githubusercontent.com/x/${name}` } });
    }
    if (u.hostname === 'objects.githubusercontent.com') {
      const b = files[u.pathname.split('/').pop()!];
      return b === undefined ? new Response('no', { status: 404 }) : new Response(typeof b === 'string' ? b : new Uint8Array(b), { status: 200, headers: { 'content-length': String(typeof b === 'string' ? Buffer.byteLength(b) : b.byteLength) } });
    }
    throw new Error('unexpected host ' + u.hostname);
  }) as unknown as typeof fetch;
  return { f, calls };
}
const cfg = { repo: REPO, publicKeyPem: PUB, current: '2.2.1', arch: 'arm64' };
const release = (m: UpdateManifest, sig?: string) => { const raw = Buffer.from(JSON.stringify(m)); return { 'latest.json': raw, 'latest.json.sig': sig ?? sign(raw), [m.files[0].name]: installer }; };

describe('signed update manifest', () => {
  it('accepts a correctly signed manifest for the release tag', () => {
    const raw = Buffer.from(JSON.stringify(manifest()));
    const r = checkManifest(raw, sign(raw), verify, { tag: 'v2.3.0', current: '2.2.1' });
    expect(r.ok && r.newer).toBe(true);
  });
  it('rejects: one changed byte, another key, a garbage signature, a version that differs from the tag, unknown fields', () => {
    const raw = Buffer.from(JSON.stringify(manifest()));
    const sig = sign(raw);
    const tampered = Buffer.from(raw); tampered[20] ^= 1;
    expect(checkManifest(tampered, sig, verify, { tag: 'v2.3.0', current: '2.2.1' }).ok).toBe(false);
    expect(checkManifest(raw, sign(raw, other.privateKey), verify, { tag: 'v2.3.0', current: '2.2.1' }).ok).toBe(false);
    expect(checkManifest(raw, 'not base64!!', verify, { tag: 'v2.3.0', current: '2.2.1' }).ok).toBe(false);
    expect(checkManifest(raw, sig, verify, { tag: 'v2.4.0', current: '2.2.1' }).ok).toBe(false);
    const extra = Buffer.from(JSON.stringify({ ...manifest(), install_script: 'curl | sh' }));
    expect(checkManifest(extra, sign(extra), verify, { tag: 'v2.3.0', current: '2.2.1' }).ok).toBe(false);
  });
  it('never offers a downgrade or the same version', () => {
    const raw = Buffer.from(JSON.stringify(manifest({ version: '2.2.0' })));
    const r = checkManifest(raw, sign(raw), verify, { tag: '2.2.0', current: '2.2.1' });
    expect(r.ok && r.newer).toBe(false);
    expect([compareVersions('2.10.0', '2.9.9') > 0, compareVersions('2.2.1', '2.2.1')]).toEqual([true, 0]);
  });
  it('picks the installer for this Mac (exact architecture, else universal)', () => {
    expect(pickFile(manifest(), 'x64')!.arch).toBe('x64');
    expect(pickFile(manifest({ files: [{ name: 'a-universal.dmg', arch: 'universal', size: 1, sha256: 'b'.repeat(64) }] }), 'arm64')!.arch).toBe('universal');
    expect(pickFile(manifest({ files: [{ name: 'a.dmg', arch: 'x64', size: 1, sha256: 'b'.repeat(64) }] }), 'arm64')).toBeNull();
  });
  it('download links must be this repository’s GitHub release assets', () => {
    expect(isReleaseAssetUrl(`https://github.com/${REPO}/releases/download/v2.3.0/latest.json`, REPO)).toBe(true);
    expect(isReleaseAssetUrl(`https://github.com/someone/else/releases/download/v2.3.0/latest.json`, REPO)).toBe(false);
    expect(isReleaseAssetUrl(`http://github.com/${REPO}/releases/download/v2.3.0/latest.json`, REPO)).toBe(false);
  });
});

describe('updater against a pretend GitHub', () => {
  let dir: string;
  beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myp-upd-')); });

  it('finds, verifies and downloads an update; the file matches the signed hash', async () => {
    const gh = github(release(manifest()));
    const r = await checkForUpdate(cfg, gh.f);
    expect(r.status).toBe('available');
    if (r.status !== 'available') return;
    expect([r.latest, r.file.arch]).toEqual(['2.3.0', 'arm64']);
    let seen = 0;
    const file = await downloadInstaller(r.file, r.url, dir, (n) => (seen = n), gh.f);
    expect(sha(fs.readFileSync(file))).toBe(r.file.sha256);
    expect(seen).toBe(installer.byteLength);
    expect(fs.statSync(file).mode & 0o077).toBe(0); // private to the user
  });
  it('a download larger than the signed size is refused (by its header, and while streaming without one) and leaves nothing', async () => {
    const m = manifest();
    const files = release(m);
    files[m.files[0].name] = Buffer.concat([installer, Buffer.alloc(4096)]);
    const gh = github(files);
    const r = await checkForUpdate(cfg, gh.f);
    if (r.status !== 'available') throw new Error('expected available');
    await expect(downloadInstaller(r.file, r.url, dir + '-big', () => {}, gh.f)).rejects.toThrow(/larger than/);
    expect(fs.existsSync(dir + '-big') ? fs.readdirSync(dir + '-big') : []).toEqual([]);
    // Same, but the server sends no content-length, so the limit must hold while streaming.
    const noLen = (async (url: string) => { const res = await gh.f(url); if (new URL(url).hostname !== 'objects.githubusercontent.com') return res; return new Response(res.body, { status: 200 }); }) as unknown as typeof fetch;
    await expect(downloadInstaller(r.file, r.url, dir + '-big2', () => {}, noLen)).rejects.toThrow(/larger than/);
    expect(fs.existsSync(dir + '-big2') ? fs.readdirSync(dir + '-big2') : []).toEqual([]);
  });

  it('a tampered installer is deleted and never offered', async () => {
    const m = manifest();
    const files = release(m);
    const evil = Buffer.from(installer); evil[5] ^= 0xff;
    files[m.files[0].name] = evil;
    const gh = github(files);
    const r = await checkForUpdate(cfg, gh.f);
    if (r.status !== 'available') throw new Error('expected available');
    await expect(downloadInstaller(r.file, r.url, dir + '-t', () => {}, gh.f)).rejects.toThrow(/does not match the signed SHA-256/);
    expect(fs.readdirSync(dir + '-t')).toEqual([]);
  });
  it('refuses an unsigned release, a wrong signature, redirects off GitHub, and builds without a key', async () => {
    const m = manifest();
    const unsigned = release(m); delete (unsigned as any)['latest.json.sig'];
    await expect(checkForUpdate(cfg, github(unsigned).f)).rejects.toThrow(/no signed update manifest/);
    await expect(checkForUpdate(cfg, github(release(m, sign(Buffer.from('{}')))).f)).rejects.toThrow(/not signed with the MYP Student Hub release key/);
    await expect(checkForUpdate(cfg, github(release(m), 'v2.3.0', { evilRedirect: true }).f)).rejects.toThrow(/Refused to download from evil.example/);
    expect((await checkForUpdate({ ...cfg, publicKeyPem: '' }, github(release(m)).f)).status).toBe('not-configured');
    expect((await checkForUpdate({ ...cfg, repo: 'not a repo' }, github(release(m)).f)).status).toBe('not-configured');
  });
  it('up to date when the signed release is not newer', async () => {
    const m = manifest({ version: '2.2.1' });
    expect((await checkForUpdate(cfg, github(release(m), 'v2.2.1').f)).status).toBe('up-to-date');
  });
});
