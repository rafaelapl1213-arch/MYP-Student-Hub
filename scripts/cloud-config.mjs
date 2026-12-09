// Reads and validates cloud.config.json for the build. PUBLIC values only.
import fs from 'node:fs';

const URL_RE = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/;

export function checkCloudConfig(c) {
  const errs = [];
  if (!c || typeof c !== 'object') return ['cloud.config.json is not an object'];
  const allowed = ['mode', 'supabaseUrl', 'publishableKey', 'webAppUrl'];
  for (const k of Object.keys(c)) if (!allowed.includes(k)) errs.push(`Unexpected field "${k}" — only ${allowed.join(', ')} are allowed (no secrets).`);
  if (!['production', 'development'].includes(c.mode)) errs.push('mode must be "production" or "development"');
  const key = String(c.publishableKey ?? '');
  if (/^sb_secret_/.test(key)) errs.push('publishableKey is a SECRET key (sb_secret_…). Use the publishable key.');
  try {
    const p = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString('utf8'));
    if (p?.role === 'service_role') errs.push('publishableKey is the SERVICE ROLE key. Use the anon/publishable key.');
  } catch {}
  if (c.mode === 'production') {
    if (!URL_RE.test(c.supabaseUrl ?? '')) errs.push('supabaseUrl must look like https://abcdefgh.supabase.co');
    if (key.length < 20) errs.push('publishableKey is missing');
  }
  if (c.webAppUrl && !/^https:\/\/[^\s]+$/.test(c.webAppUrl)) errs.push('webAppUrl must be an https:// URL');
  return errs;
}

export function loadCloudConfig(file = 'cloud.config.json', env = process.env) {
  // Test builds: MYP_CLOUD=off builds with NO cloud project, whatever cloud.config.json says, so automated tests can
  // never embed or contact the production project.
  if (env.MYP_CLOUD === 'off') return { mode: 'development', supabaseUrl: '', publishableKey: '', webAppUrl: '' };
  let c = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { mode: 'development', supabaseUrl: '', publishableKey: '', webAppUrl: '' };
  // 2.0.0 compatibility: the old VITE_SUPABASE_* build variables still produce a production build.
  if (c.mode === 'development' && env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY)
    c = { mode: 'production', supabaseUrl: env.VITE_SUPABASE_URL, publishableKey: env.VITE_SUPABASE_ANON_KEY, webAppUrl: env.VITE_WEB_APP_URL || c.webAppUrl || '' };
  const errs = checkCloudConfig(c);
  if (errs.length) throw new Error('cloud.config.json is invalid:\n - ' + errs.join('\n - '));
  return { mode: c.mode, supabaseUrl: (c.supabaseUrl || '').replace(/\/$/, ''), publishableKey: c.publishableKey || '', webAppUrl: c.webAppUrl || '' };
}

/** The production project URL in cloud.config.json, if any (used by the test scripts to refuse production builds). */
export function productionUrl(file = 'cloud.config.json') {
  try { const c = JSON.parse(fs.readFileSync(file, 'utf8')); return c.mode === 'production' && c.supabaseUrl ? c.supabaseUrl.replace(/\/$/, '') : ''; } catch { return ''; }
}

/** Throws if a built bundle folder contains the production project URL. */
export function assertTestBuild(dir, file = 'cloud.config.json') {
  const url = productionUrl(file);
  if (!url || !fs.existsSync(dir)) return;
  const host = new URL(url).host;
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name]);
  for (const f of walk(dir)) {
    if (!/\.(js|cjs|mjs|html)$/.test(f)) continue;
    if (fs.readFileSync(f, 'utf8').includes(host)) throw new Error(`${f} contains the production cloud project (${host}). Tests must not use it: rebuild with MYP_CLOUD=off (npm run build:test / test:web).`);
  }
}
