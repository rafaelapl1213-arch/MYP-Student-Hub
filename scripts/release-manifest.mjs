#!/usr/bin/env node
/**
 * Builds and signs latest.json for a release.
 *   UPDATE_SIGNING_KEY="$(cat key.pem)" node scripts/release-manifest.mjs <dir-with-dmgs> [notes.md]
 * Writes <dir>/latest.json and <dir>/latest.json.sig, then verifies the signature with the PUBLIC key built into the
 * app (electron/release-config.ts) — so a release can never be signed with a key the app would not accept.
 * The private key comes only from the environment (a CI secret) and is never written to disk or printed.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dir = path.resolve(process.argv[2] ?? 'release');
const notes = process.argv[3] ? fs.readFileSync(process.argv[3], 'utf8').slice(0, 20000) : '';
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const files = fs.readdirSync(dir)
  .filter((n) => n.startsWith(`MYP-Student-Hub-${version}-`) && n.endsWith('.dmg'))
  .map((name) => {
    const buf = fs.readFileSync(path.join(dir, name));
    const arch = /-(arm64|x64|universal)\.dmg$/.exec(name)?.[1];
    if (!arch) throw new Error(`Cannot tell the architecture of ${name}`);
    return { name, arch, size: buf.byteLength, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  });
if (!files.length) { console.error(`No MYP-Student-Hub-${version}-*.dmg in ${dir}`); process.exit(1); }
const manifest = { schema: 1, app: 'myp-student-hub', version, released: new Date().toISOString().slice(0, 10), notes, files };
const raw = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(dir, 'latest.json'), raw);
const pem = process.env.UPDATE_SIGNING_KEY;
if (!pem) { console.error('UPDATE_SIGNING_KEY is not set: latest.json written but NOT signed. The app will refuse it.'); process.exit(1); }
const sig = crypto.sign(null, raw, crypto.createPrivateKey(pem)).toString('base64');
fs.writeFileSync(path.join(dir, 'latest.json.sig'), sig + '\n');
const cfg = fs.readFileSync(path.join(root, 'electron/release-config.ts'), 'utf8');
const pubJson = /UPDATE_PUBLIC_KEY_PEM = ("(?:[^"\\]|\\.)*")/.exec(cfg)?.[1];
if (!pubJson) { console.error('electron/release-config.ts has no public key: run npm run release:keygen first.'); process.exit(1); }
if (!crypto.verify(null, raw, crypto.createPublicKey(JSON.parse(pubJson)), Buffer.from(sig, 'base64'))) {
  console.error('The signing key does not match the public key built into the app. Not releasing.');
  process.exit(1);
}
console.log(`Signed latest.json for ${version}:`);
for (const f of files) console.log(`  ${f.name}  ${f.arch}  ${f.size} bytes  sha256 ${f.sha256}`);
