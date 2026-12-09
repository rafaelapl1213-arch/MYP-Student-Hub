#!/usr/bin/env node
// One-time owner step: write the PUBLIC production cloud config used by builds.
// Usage: node scripts/configure-cloud.mjs --url https://xxxx.supabase.co --key sb_publishable_... [--web https://you.github.io/myp/]
//        node scripts/configure-cloud.mjs --reset      (back to development / no built-in cloud)
import fs from 'node:fs';
import { checkCloudConfig } from './cloud-config.mjs';

const a = process.argv.slice(2);
const arg = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
let cfg;
if (a.includes('--reset')) cfg = { mode: 'development', supabaseUrl: '', publishableKey: '', webAppUrl: '' };
else cfg = { mode: 'production', supabaseUrl: (arg('--url') || '').replace(/\/$/, ''), publishableKey: arg('--key') || '', webAppUrl: arg('--web') || '' };
const errs = checkCloudConfig(cfg);
if (errs.length) {
  console.error('Not saved:\n - ' + errs.join('\n - '));
  process.exit(1);
}
fs.writeFileSync('cloud.config.json', JSON.stringify(cfg, null, 2) + '\n');
console.log(`cloud.config.json saved (mode: ${cfg.mode}). Rebuild the app and the iPhone web app to use it.`);
