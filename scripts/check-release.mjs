#!/usr/bin/env node
// 2.2.2 release gate (run by the release workflow after `npm run dist:mac`, or by hand on a Mac):
//  - cloud.config.json is the production configuration (public URL + publishable key only);
//  - every packaged app carries that configuration in its bundled code (a test build has none and is refused);
//  - every packaged app carries the Ed25519 update public key;
//  - no electron-updater metadata (app-update.yml) is shipped: the app uses only the signed latest.json updater;
//  - on macOS, each .app is built for the architecture its folder claims (lipo) and its ad-hoc signature verifies.
// Usage: node scripts/check-release.mjs [releaseDir]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as asar from '@electron/asar';
import { productionUrl } from './cloud-config.mjs';

const dir = process.argv[2] || 'release';
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1; };
const ok = (m) => console.log('✓ ' + m);

const url = productionUrl();
if (!url) fail('cloud.config.json has no production project: a release must be built with the production configuration');
else ok(`production cloud configuration: ${new URL(url).host}`);

const apps = fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => /^mac(-arm64|-universal)?$/.test(d)).flatMap((d) => fs.readdirSync(path.join(dir, d)).filter((a) => a.endsWith('.app')).map((a) => ({ folder: d, app: path.join(dir, d, a) }))) : [];
if (!apps.length) fail(`no packaged .app found under ${dir}/mac*/`);
const keyFile = 'electron/release-config.ts';
const pubKey = fs.existsSync(keyFile) ? (/-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/.exec(fs.readFileSync(keyFile, 'utf8')) ?? [''])[0].replace(/\\n/g, '\n').split('\n').find((l) => l && !l.startsWith('-----')) : null;

for (const { folder, app } of apps) {
  const res = path.join(app, 'Contents', 'Resources');
  const archive = path.join(res, 'app.asar');
  const files = asar.listPackage(archive).map((f) => f.replace(/^[\\/]/, ''));
  const code = files.filter((f) => /^(dist-electron\/.*\.cjs|dist\/assets\/.*\.js)$/.test(f)).map((f) => asar.extractFile(archive, f).toString('utf8')).join('\n');
  if (url && code.includes(url)) ok(`${folder}: production cloud URL is built in`);
  else if (url) fail(`${folder}: the production cloud URL is NOT in the packaged code (test or development build?)`);
  if (pubKey && code.includes(pubKey)) ok(`${folder}: Ed25519 update public key is built in`);
  else if (pubKey) fail(`${folder}: the update public key is missing from the packaged code`);
  if (fs.existsSync(path.join(res, 'app-update.yml'))) fail(`${folder}: ships app-update.yml (unused, unsigned electron-updater metadata)`);
  else ok(`${folder}: no electron-updater metadata`);
  if (process.platform === 'darwin') {
    const bin = path.join(app, 'Contents', 'MacOS', path.basename(app, '.app'));
    const archs = execFileSync('lipo', ['-archs', bin]).toString().trim();
    const want = folder === 'mac-arm64' ? 'arm64' : folder === 'mac-universal' ? 'x86_64 arm64' : 'x86_64';
    if (archs.split(' ').sort().join(' ') === want.split(' ').sort().join(' ')) ok(`${folder}: binary architecture ${archs}`);
    else fail(`${folder}: binary architecture is ${archs}, expected ${want}`);
    try { execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'pipe' }); ok(`${folder}: ad-hoc signature verifies`); } catch (e) { fail(`${folder}: codesign --verify failed: ${e.stderr}`); }
  } else console.log(`– ${folder}: architecture and signature checks need macOS (lipo, codesign); not run here`);
}
if (process.exitCode) console.error('\nRelease check FAILED.');
else console.log('\nRelease check passed.');
