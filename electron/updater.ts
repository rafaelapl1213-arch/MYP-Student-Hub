/**
 * 2.2.1 GitHub Releases updater (Mac app). Guided and verifiable, never silent:
 *  1. check: read the latest release of the configured repository; download latest.json + latest.json.sig; verify
 *     the Ed25519 signature with the public key built into this app; refuse anything unsigned, mismatched or older.
 *  2. download (only when the student asks): first a verified backup of all data, then the installer for this Mac's
 *     architecture, streamed to disk while hashing; the size and SHA-256 must match the signed manifest exactly.
 *  3. the file keeps (receives) the macOS quarantine flag, so Gatekeeper checks the new app when it is opened.
 *     Nothing is installed automatically, Gatekeeper is never bypassed, and the student replaces the app by
 *     dragging it to Applications (guided). Data lives outside the app and is not touched by the replacement.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ALLOWED_DOWNLOAD_HOSTS, MANIFEST_NAME, MAX_MANIFEST_BYTES, SIGNATURE_NAME, checkManifest, isReleaseAssetUrl, pickFile, type ManifestFile, type UpdateManifest } from '../shared/update-manifest';

const run = promisify(execFile);
type Fetch = typeof fetch;

export interface UpdateConfig { repo: string; publicKeyPem: string; current: string; arch: string }
export type CheckResult =
  | { status: 'not-configured'; reason: string; current: string }
  | { status: 'up-to-date'; current: string; latest: string }
  | { status: 'available'; current: string; latest: string; notes: string; released: string; file: ManifestFile; url: string; page: string };

/** GET with redirects followed by hand, each hop restricted to GitHub's release hosts, and a byte limit. */
async function get(f: Fetch, url: string, limit: number, accept = 'application/octet-stream'): Promise<Response> {
  let u = url;
  for (let hop = 0; hop < 6; hop++) {
    const host = new URL(u).hostname;
    if (new URL(u).protocol !== 'https:' || (!ALLOWED_DOWNLOAD_HOSTS.includes(host) && host !== 'api.github.com')) throw new Error(`Refused to download from ${host}`);
    const r = await f(u, { redirect: 'manual', headers: { accept, 'user-agent': 'MYP-Student-Hub-Updater' } });
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      if (!loc) throw new Error('Bad redirect');
      u = new URL(loc, u).href;
      continue;
    }
    if (!r.ok) throw new Error(`GitHub returned HTTP ${r.status}`);
    const len = Number(r.headers.get('content-length') ?? 0);
    if (len > limit) throw new Error('The download is larger than expected');
    return r;
  }
  throw new Error('Too many redirects');
}
async function small(f: Fetch, url: string): Promise<Uint8Array> {
  const b = new Uint8Array(await (await get(f, url, MAX_MANIFEST_BYTES)).arrayBuffer());
  if (b.byteLength > MAX_MANIFEST_BYTES) throw new Error('The update manifest is too large');
  return b;
}

export async function checkForUpdate(cfg: UpdateConfig, f: Fetch = fetch): Promise<CheckResult> {
  if (!cfg.publicKeyPem) return { status: 'not-configured', reason: 'This build has no update signing key, so it cannot verify updates.', current: cfg.current };
  if (!/^[\w.-]+\/[\w.-]+$/.test(cfg.repo)) return { status: 'not-configured', reason: 'No GitHub repository is set for updates.', current: cfg.current };
  const rel: any = await (await get(f, `https://api.github.com/repos/${cfg.repo}/releases/latest`, 2 * 1024 * 1024, 'application/vnd.github+json')).json();
  const tag = String(rel.tag_name ?? '');
  const assets: { name: string; browser_download_url: string }[] = Array.isArray(rel.assets) ? rel.assets : [];
  const asset = (n: string) => assets.find((a) => a.name === n && isReleaseAssetUrl(a.browser_download_url, cfg.repo))?.browser_download_url;
  const mUrl = asset(MANIFEST_NAME), sUrl = asset(SIGNATURE_NAME);
  if (!mUrl || !sUrl) throw new Error('The latest release has no signed update manifest, so it was not offered.');
  const [raw, sig] = await Promise.all([small(f, mUrl), small(f, sUrl)]);
  const key = crypto.createPublicKey(cfg.publicKeyPem);
  const res = checkManifest(raw, Buffer.from(sig).toString('utf8'), (d, s) => crypto.verify(null, d, key, s), { tag, current: cfg.current });
  if (!res.ok) throw new Error(res.reason);
  if (!res.newer) return { status: 'up-to-date', current: cfg.current, latest: res.manifest.version };
  const file = pickFile(res.manifest, cfg.arch);
  if (!file) throw new Error(`The release has no installer for this Mac (${cfg.arch}).`);
  const url = asset(file.name);
  if (!url) throw new Error('The installer named in the signed manifest is missing from the release.');
  return { status: 'available', current: cfg.current, latest: res.manifest.version, notes: res.manifest.notes, released: res.manifest.released, file, url, page: String(rel.html_url ?? '') };
}

/** Streams the installer to `dir`, hashing as it goes. Only a file whose size and SHA-256 match is kept. */
export async function downloadInstaller(file: ManifestFile, url: string, dir: string, onProgress: (received: number) => void, f: Fetch = fetch): Promise<string> {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const final = path.join(dir, path.basename(file.name));
  const part = final + '.part';
  const r = await get(f, url, file.size);
  if (!r.body) throw new Error('Empty download');
  const hash = crypto.createHash('sha256');
  const out = fs.openSync(part, 'w', 0o600);
  let received = 0;
  try {
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > file.size) throw new Error('The download is larger than the signed manifest says');
      hash.update(value);
      fs.writeSync(out, value);
      onProgress(received);
    }
  } catch (e) {
    fs.closeSync(out);
    fs.rmSync(part, { force: true });
    throw e;
  }
  fs.closeSync(out);
  const digest = hash.digest('hex');
  if (received !== file.size || digest !== file.sha256) {
    fs.rmSync(part, { force: true });
    throw new Error('The download does not match the signed SHA-256. It was deleted and nothing was installed.');
  }
  fs.renameSync(part, final);
  return final;
}

/**
 * macOS: mark the download as coming from the internet so Gatekeeper checks it (and the app copied out of it) when
 * opened. If the flag cannot be set and confirmed, the file is deleted rather than offered without it.
 */
export async function quarantine(file: string, platform = process.platform): Promise<void> {
  if (platform !== 'darwin') return;
  const value = `0081;${Math.floor(Date.now() / 1000).toString(16)};MYP Student Hub;${crypto.randomUUID().toUpperCase()}`;
  try {
    await run('/usr/bin/xattr', ['-w', 'com.apple.quarantine', value, file]);
    const { stdout } = await run('/usr/bin/xattr', ['-p', 'com.apple.quarantine', file]);
    if (!stdout.trim().startsWith('0081;')) throw new Error('not set');
  } catch {
    fs.rmSync(file, { force: true });
    throw new Error('Could not mark the download for Gatekeeper checking, so it was deleted.');
  }
}

export type { UpdateManifest };
