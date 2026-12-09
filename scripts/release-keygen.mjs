#!/usr/bin/env node
/**
 * Creates the Ed25519 key pair that signs update manifests.
 *   node scripts/release-keygen.mjs [path-for-private-key]
 * - The PRIVATE key is written outside the repository (default: ~/myp-release-signing-key.pem, mode 600) and is never
 *   printed. Store it as the GitHub Actions secret UPDATE_SIGNING_KEY, keep an offline copy, then delete the file.
 * - The PUBLIC key is written into electron/release-config.ts so every build can verify updates.
 * Refuses to overwrite an existing key: replacing it would stop already-installed apps from accepting updates.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.resolve(process.argv[2] ?? path.join(os.homedir(), 'myp-release-signing-key.pem'));
if (out.startsWith(root + path.sep)) { console.error('Refusing to write the private key inside the repository.'); process.exit(1); }
if (fs.existsSync(out)) { console.error(`${out} already exists. Not overwritten.`); process.exit(1); }
const cfgFile = path.join(root, 'electron/release-config.ts');
const cfg = fs.readFileSync(cfgFile, 'utf8');
if (!/UPDATE_PUBLIC_KEY_PEM = ''/.test(cfg) && !process.argv.includes('--rotate')) {
  console.error('electron/release-config.ts already has a public key. Rotating it means installed apps stop accepting updates until they are updated by hand; pass --rotate if you really mean it.');
  process.exit(1);
}
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
fs.writeFileSync(out, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString().trim();
fs.writeFileSync(cfgFile, cfg.replace(/export const UPDATE_PUBLIC_KEY_PEM = [^;]*;/, `export const UPDATE_PUBLIC_KEY_PEM = ${JSON.stringify(pub + '\n')};`));
console.log(`Private key written to ${out} (permissions 600). It was not printed.`);
console.log('Public key written to electron/release-config.ts:\n' + pub);
console.log('\nNext:\n  gh secret set UPDATE_SIGNING_KEY < "' + out + '"\n  (then keep an offline copy and delete the file)');
