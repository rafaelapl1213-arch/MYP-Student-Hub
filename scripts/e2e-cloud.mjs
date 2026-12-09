// End-to-end test of accounts and sync through the REAL Electron UI, two "Macs" (separate profiles) and two students,
// against scripts/fake-cloud-server.mjs: real migrations + Row Level Security on PostgreSQL 16, simulated Auth/email.
// Usage: npm run build && xvfb-run -a node scripts/e2e-cloud.mjs   (needs PostgreSQL 16; see tests/helpers/pg.ts)
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { assertTestBuild, productionUrl } from './cloud-config.mjs';
import { startFakeCloud } from './fake-cloud-server.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myp e2e cloud '));
const shots = process.env.SHOTS_DIR || path.join('test-results', 'screenshots');
fs.mkdirSync(shots, { recursive: true });
const packaged = process.env.MYP_E2E_EXECUTABLE || null;

// Never test against the production cloud: refuse a build (or packaged app) that embeds it.
if (packaged) {
  const asar = path.join(path.dirname(packaged), 'resources', 'app.asar');
  const prod = productionUrl();
  if (prod && fs.existsSync(asar) && fs.readFileSync(asar).includes(Buffer.from(new URL(prod).host))) throw new Error('The packaged app embeds the production cloud project. Build it with MYP_CLOUD=off (npm run dist:linux-dir:e2e).');
} else {
  assertTestBuild('dist'); assertTestBuild('dist-electron');
}
const errors = [];
const apps = [];
let step = 0;
const log = (m) => console.log(`  ✓ ${++step}. ${m}`);
const fc = await startFakeCloud();
const ANA = { name: 'Ana Ruiz', email: 'ana@example.test', password: 'correct horse 42' };
const BEN = { name: 'Ben Ito', email: 'ben@example.test', password: 'battery staple 7' };

async function launch(profile) {
  const dataDir = path.join(root, profile);
  fs.mkdirSync(dataDir, { recursive: true });
  const env = { ...process.env, MYP_DATA_DIR: dataDir, MYP_TEST: '1', MYP_FAKE_CLOUD_URL: fc.url };
  delete env.NODE_OPTIONS;
  const app = await electron.launch({ args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), ...(packaged ? [] : ['.'])], env, ...(packaged ? { executablePath: packaged } : {}) });
  apps.push([profile, app]);
  const win = await app.firstWindow();
  win.on('pageerror', (e) => errors.push(`${profile} pageerror: ${e.message}`));
  win.on('console', (m) => m.type() === 'error' && !/Autofill|DevTools|Electron Security Warning|favicon|Failed to load resource/.test(m.text()) && errors.push(`${profile} console: ${m.text()}`));
  await win.waitForLoadState('domcontentloaded');
  return { app, win, dataDir };
}
const shot = async (app, name) => {
  await new Promise((r) => setTimeout(r, 250));
  const b64 = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(b64, 'base64'));
};
const latestCode = async (email) => {
  for (let i = 0; i < 50; i++) {
    const m = fc.mail(email).at(-1);
    if (m) return m.code;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('no email for ' + email);
};
const cloudRows = async (email) => Number((await fc.admin.query('select count(*) n from sync_records s join auth.users u on u.id = s.user_id where u.email = $1 and not s.deleted', [email])).rows[0].n);
const status = (win) => win.evaluate(() => window.api.cloud.status());
const waitStatus = async (win, want) => {
  for (let i = 0; i < 100; i++) {
    const s = await status(win);
    if (s.sync?.status === want) return s;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`sync status never became ${want}: ${JSON.stringify((await status(win)).sync)}`);
};

try {
  // ---------- Mac A: brand-new student creates an account ----------
  let A = await launch('mac-a');
  await A.win.locator('[data-page="welcome"]').waitFor({ timeout: 15000 });
  for (const b of ['Create account', 'Sign in', 'Continue on this device only']) assert.ok(await A.win.getByRole('button', { name: b }).isVisible(), b);
  await shot(A.app, 'cloud-01-welcome');
  await A.win.getByTestId('welcome-create').click();
  await A.win.getByTestId('su-name').fill(ANA.name);
  await A.win.getByTestId('su-email').fill(ANA.email);
  await A.win.getByTestId('su-password').fill(ANA.password);
  await A.win.getByTestId('su-confirm').fill(ANA.password + 'x');
  await A.win.getByTestId('su-submit').click();
  await A.win.getByTestId('auth-error').getByText('don’t match').waitFor();
  assert.equal(fc.mail(ANA.email).length, 0, 'nothing sent while the form is invalid');
  await A.win.getByTestId('su-password').fill('short');
  await A.win.getByTestId('su-confirm').fill('short');
  await A.win.getByTestId('su-submit').click();
  await A.win.getByTestId('auth-error').getByText('at least 10').waitFor();
  // show/hide password
  assert.equal(await A.win.getByTestId('su-password').getAttribute('type'), 'password');
  await A.win.getByRole('button', { name: 'Show password' }).first().click();
  assert.equal(await A.win.getByTestId('su-password').getAttribute('type'), 'text');
  await A.win.getByTestId('su-password').fill(ANA.password);
  await A.win.getByTestId('su-confirm').fill(ANA.password);
  // Invitation-only: no code → refused in the app; a made-up code → refused by the database trigger.
  await A.win.getByTestId('su-submit').click();
  await A.win.getByTestId('auth-error').getByText('invitation code').waitFor();
  await A.win.getByTestId('su-invite').fill('AAAA-BBBB-CCCC-DDDD');
  await A.win.getByTestId('su-submit').click();
  await A.win.getByTestId('auth-error').getByText('isn’t valid, has expired or was already used').waitFor();
  assert.equal(fc.mail(ANA.email).length, 0, 'no account and no email without a valid invitation');
  const [anaCode] = await fc.invite();
  await A.win.getByTestId('su-invite').fill(anaCode.toLowerCase());
  await shot(A.app, 'cloud-02-signup');
  await A.win.getByTestId('su-submit').click();
  await A.win.getByTestId('verify-code').waitFor();
  assert.match(await A.win.getByTestId('verify-resend').innerText(), /in \d+s/, 'resend has a cooldown');
  assert.ok(await A.win.getByTestId('verify-resend').isDisabled());
  log('sign-up form: name, email, password + confirmation, show/hide, validation errors; invitation required (missing and made-up codes refused); then the 6-digit code screen with a resend cooldown');

  await A.win.getByTestId('verify-code').fill('000000');
  await A.win.getByTestId('verify-submit').click();
  await A.win.getByTestId('auth-error').getByText('wrong or has expired').waitFor();
  await A.win.getByTestId('verify-code').fill(await latestCode(ANA.email));
  await shot(A.app, 'cloud-03-verify');
  await A.win.getByTestId('verify-submit').click();
  // straight into the academic setup, name prefilled from the account
  await A.win.getByPlaceholder('What should we call you?').waitFor();
  assert.equal(await A.win.getByPlaceholder('What should we call you?').inputValue(), ANA.name);
  for (let i = 0; i < 3; i++) await A.win.getByRole('button', { name: 'Continue' }).click();
  await A.win.getByRole('button', { name: 'Finish setup' }).click();
  await A.win.locator('[data-page="today"]').waitFor({ timeout: 20000 });
  let s = await waitStatus(A.win, 'synced');
  assert.equal(s.user.email, ANA.email);
  const anaLocal = await A.win.evaluate(() => window.api.db.counts());
  assert.ok((await cloudRows(ANA.email)) >= anaLocal.subjects + anaLocal.academic_years, 'new workspace uploaded');
  assert.equal(await A.win.getByTestId('connect-nudge').count(), 0, 'no "connect" hint once linked');
  log(`wrong code rejected; correct code verifies, academic setup runs with the name prefilled, workspace linked and synced (${await cloudRows(ANA.email)} cloud rows)`);

  // Study time on Mac A
  const start = new Date(Date.now() - 50 * 60000);
  await A.win.evaluate(async (st) => window.api.db.create('focus_logs', { started_at: st, ended_at: new Date().toISOString(), focus_minutes: 50, session_type: 'stopwatch', topic: 'Moles' }), start.toISOString());
  await A.win.evaluate(() => window.api.cloud.cmd('syncNow'));
  await waitStatus(A.win, 'synced');

  // Restart: still signed in (when the OS keychain is available), still linked.
  await A.app.close();
  A = await launch('mac-a');
  await A.win.locator('[data-page="today"]').waitFor({ timeout: 15000 });
  s = await status(A.win);
  if (s.persistentSession) assert.equal(s.user?.email, ANA.email, 'session survives restart');
  log(s.persistentSession ? 'restart: Mac A is still signed in and linked' : 'restart: OS keychain unavailable in this environment, so the session is memory-only (the app says so); data stays local');
  if (!s.user) {
    await A.win.evaluate((a) => window.api.cloud.cmd('signIn', a), { email: ANA.email, password: ANA.password });
  }

  // ---------- Mac B: same student signs in on a second computer ----------
  let B = await launch('mac-b');
  await B.win.locator('[data-page="welcome"]').waitFor({ timeout: 15000 });
  await B.win.getByTestId('welcome-signin').click();
  await B.win.getByTestId('si-email').fill(ANA.email);
  await B.win.getByTestId('si-password').fill('wrong password!');
  await B.win.getByTestId('si-submit').click();
  await B.win.getByTestId('auth-error').getByText('Wrong email or password').waitFor();
  await B.win.getByTestId('si-password').fill(ANA.password);
  await B.win.getByTestId('si-submit').click();
  await B.win.getByTestId('restore-offer').waitFor();
  await shot(B.app, 'cloud-04-restore');
  await B.win.getByTestId('restore-adopt').click();
  await B.win.locator('[data-page="today"]').waitFor({ timeout: 20000 });
  await waitStatus(B.win, 'synced');
  const bCounts = await B.win.evaluate(() => window.api.db.counts());
  const aCounts = await A.win.evaluate(() => window.api.db.counts());
  for (const t of ['subjects', 'academic_years', 'focus_logs', 'academic_periods']) assert.equal(bCounts[t], aCounts[t], `${t} identical on both Macs`);
  const bSettings = await B.win.evaluate(() => window.api.settings.get());
  assert.equal(bSettings.profile.name, ANA.name);
  log('second Mac: wrong password rejected; sign in → "download my data" → same subjects, year, semesters, study time and profile as Mac A');

  // Edit on B, deletion on A, both converge; study minutes are not duplicated.
  const subj = (await B.win.evaluate(() => window.api.db.list('subjects')))[0];
  await B.win.evaluate((id) => window.api.db.update('subjects', id, { name: 'Maths (renamed on B)' }), subj.id);
  await B.win.evaluate(() => window.api.cloud.cmd('syncNow'));
  await A.win.evaluate(() => window.api.cloud.cmd('syncNow'));
  assert.equal((await A.win.evaluate((id) => window.api.db.get('subjects', id), subj.id)).name, 'Maths (renamed on B)');
  const log1 = (await A.win.evaluate(() => window.api.db.list('focus_logs')))[0];
  await A.win.evaluate(() => window.api.cloud.cmd('syncNow'));
  await B.win.evaluate(() => window.api.cloud.cmd('syncNow'));
  const minutes = async (w) => (await w.evaluate(() => window.api.db.list('focus_logs'))).reduce((t, f) => t + f.focus_minutes, 0);
  assert.equal(await minutes(A.win), 50);
  assert.equal(await minutes(B.win), 50, 'study minutes counted once on each Mac after repeated syncs');
  await A.win.evaluate((id) => window.api.db.remove('focus_logs', id), log1.id);
  await A.win.evaluate(() => window.api.cloud.cmd('syncNow'));
  await B.win.evaluate(() => window.api.cloud.cmd('syncNow'));
  assert.equal(await minutes(B.win), 0, 'deletion reached Mac B');
  log('edit on Mac B reaches Mac A; repeated syncs never duplicate study minutes; a deletion on Mac A reaches Mac B');

  // ---------- Account isolation: Ben signs in on Mac B ----------
  await B.win.evaluate(() => window.api.cloud.cmd('signOut'));
  // A used code cannot be reused for a second account.
  const reuse = await B.win.evaluate((b) => window.api.cloud.cmd('signUp', b).then(() => 'accepted', (e) => e.message), { ...BEN, invite: anaCode });
  assert.match(reuse, /already used/);
  const signUpBen = await B.win.evaluate((b) => window.api.cloud.cmd('signUp', b), { ...BEN, invite: (await fc.invite())[0] });
  assert.ok(signUpBen.needsConfirmation);
  await B.win.evaluate(async (a) => window.api.cloud.cmd('confirmSignup', a), { email: BEN.email, code: await latestCode(BEN.email) });
  s = await B.win.evaluate(() => window.api.cloud.cmd('syncNow'));
  assert.equal(s.status, 'account_mismatch', 'Mac B refuses to sync Ana’s data into Ben’s account');
  assert.equal(await cloudRows(BEN.email), 0, 'nothing of Ana’s was uploaded to Ben');
  // Ben's view through the API: he cannot read Ana's rows (RLS), and the preview shows his own empty account.
  const benPreview = await B.win.evaluate(() => window.api.cloud.cmd('preview'));
  assert.equal(benPreview.remoteTotal, 0);
  assert.ok(benPreview.mismatch);
  await B.win.locator('aside').getByRole('button', { name: /^Account/ }).first().click();
  await B.win.getByText('belongs to a different account').waitFor();
  await shot(B.app, 'cloud-05-mismatch');
  log('Ben signs in on Mac B: sync stops with "account mismatch", nothing of Ana’s is uploaded to Ben, and Ben’s account reads as empty');

  // Switch Mac B to Ben: verified backup first, then only Ben's data is shown.
  const anaOnB = await B.win.evaluate(() => window.api.db.counts());
  await B.win.evaluate(() => window.api.cloud.cmd('switchAccount', { userId: null }).catch((e) => e.message)).then((m) => assert.match(String(m), /Sign in/));
  const benId = (await status(B.win)).user.id;
  await B.win.evaluate((id) => window.api.cloud.cmd('switchAccount', { userId: id }), benId);
  const after = await B.win.evaluate(() => window.api.db.counts());
  assert.equal(after.subjects, 0, 'Ana’s subjects are no longer shown on Mac B');
  assert.equal(after.focus_logs, 0);
  const backups = fs.readdirSync(path.join(B.dataDir, 'Backups')).filter((f) => f.startsWith('safety-before-account-switch-'));
  assert.equal(backups.length, 1, 'backup written before switching');
  assert.ok(anaOnB.subjects > 0);
  assert.ok((await cloudRows(ANA.email)) > 0, 'Ana’s cloud data untouched');
  assert.equal(await cloudRows(BEN.email), 0, 'nothing uploaded to Ben by the switch itself');
  // Ben's account is new, so Mac B runs the academic setup for him (already signed in) and links it.
  await B.win.getByPlaceholder('What should we call you?').waitFor({ timeout: 15000 });
  assert.equal(await B.win.getByPlaceholder('What should we call you?').inputValue(), BEN.name, 'Ana’s profile name is not carried over');
  for (let i = 0; i < 3; i++) await B.win.getByRole('button', { name: 'Continue' }).click();
  await B.win.getByRole('button', { name: 'Finish setup' }).click();
  await B.win.locator('aside').waitFor({ timeout: 20000 });
  await waitStatus(B.win, 'synced');
  const benBase = await cloudRows(BEN.email);
  // Ben adds a record; Ana never receives it.
  await B.win.evaluate(() => window.api.db.create('notes', { title: 'Ben only' }));
  await B.win.evaluate(() => window.api.cloud.cmd('syncNow'));
  await A.win.evaluate(() => window.api.cloud.cmd('syncNow'));
  assert.equal((await A.win.evaluate(() => window.api.db.list('notes'))).filter((n) => n.title === 'Ben only').length, 0);
  assert.equal(await cloudRows(BEN.email), benBase + 1);
  assert.equal((await A.win.evaluate(() => window.api.settings.get())).profile.name, ANA.name, 'Ana’s profile untouched');
  log(`switch account: backup ${backups[0]} written, Mac B now shows only Ben’s data; Ben’s note never reaches Ana; Ana’s cloud copy untouched`);

  // ---------- Mac C: existing local-only path ----------
  let C = await launch('mac-c');
  await C.win.locator('[data-page="welcome"]').waitFor({ timeout: 15000 });
  await C.win.getByTestId('welcome-local').click();
  await C.win.getByRole('button', { name: 'Get started' }).click();
  for (let i = 0; i < 3; i++) await C.win.getByRole('button', { name: 'Continue' }).click();
  await C.win.getByRole('button', { name: 'Finish setup' }).click();
  await C.win.locator('[data-page="today"]').waitFor({ timeout: 15000 });
  await C.win.getByTestId('connect-nudge').waitFor();
  assert.equal((await status(C.win)).user, null);
  await C.win.getByTestId('connect-nudge').getByRole('button', { name: 'Not now' }).click();
  assert.equal(await C.win.getByTestId('connect-nudge').count(), 0);
  log('"Continue on this device only": full setup with no account; a dismissible "connect" hint, never a forced sign-in');

  // Forgot password on Mac C (6-digit code), then the account works with the new password.
  await C.app.close();
  fs.rmSync(path.join(root, 'mac-c'), { recursive: true, force: true });
  C = await launch('mac-c');
  await C.win.getByTestId('welcome-forgot').click();
  await C.win.getByTestId('fp-email').fill(ANA.email);
  const before = fc.mail(ANA.email).length;
  await C.win.getByTestId('fp-submit').click();
  await C.win.getByTestId('rp-code').waitFor();
  for (let i = 0; i < 50 && fc.mail(ANA.email).length === before; i++) await new Promise((r) => setTimeout(r, 100));
  await C.win.getByTestId('rp-code').fill(await latestCode(ANA.email));
  await C.win.getByTestId('rp-password').fill('a brand new pass 1');
  await C.win.getByTestId('rp-confirm').fill('a brand new pass 1');
  await C.win.getByTestId('rp-submit').click();
  await C.win.getByTestId('restore-offer').waitFor();
  log('forgot password: 6-digit recovery code + new password signs in and offers Ana’s data');
  await C.app.close();

  // ---------- Community: Ana (Mac A) and Ben (Mac B, no study yet) ----------
  // The 50-minute log was deleted above (step 5): the server no longer counts it. Ana studies 45 minutes now.
  await A.win.evaluate(() => window.api.db.create('focus_logs', { started_at: new Date(Date.now() - 46 * 60000).toISOString(), ended_at: new Date(Date.now() - 60000).toISOString(), focus_minutes: 45, session_type: 'stopwatch', topic: 'Stoichiometry' }));
  await A.win.evaluate(() => window.api.cloud.cmd('syncNow'));
  await waitStatus(A.win, 'synced');
  await A.win.getByTestId('community-notice').waitFor();
  await A.win.getByRole('button', { name: 'Review privacy' }).click();
  await A.win.locator('[data-page="community"]').waitFor();
  const gold = A.win.getByTestId('podium-1');
  await gold.waitFor({ timeout: 15000 }).catch(async (e) => {
    console.log('Community page:', await A.win.locator('[data-page="community"]').innerText());
    throw e;
  });
  assert.match(await gold.innerText(), /\(you\)/);
  assert.match(await gold.innerText(), /0\.8 h/);
  await shot(A.app, 'cloud-10-community-week');
  await A.win.getByTestId('community-tab-members').click();
  await A.win.getByTestId('member-total').getByText('2 members').waitFor();
  const listText = await A.win.getByTestId('member-list').innerText();
  assert.ok(!/@example\.test/.test(listText), 'no e-mail addresses in the member list');
  assert.equal(await A.win.locator('[data-testid="member-list"] li').count(), 2, 'Ben is listed with zero hours');
  await A.win.getByTestId('community-tab-privacy').click();
  await A.win.getByTestId('username').fill('Ana_R');
  await A.win.getByRole('button', { name: 'Save' }).click();
  await A.win.getByText('Username saved.').waitFor();
  await A.win.getByTestId('community-tab-members').click();
  await A.win.getByTestId('member-search').fill('ana_');
  await A.win.locator('[data-testid="member-list"] li[data-me]').getByText('Ana_R').waitFor();
  await shot(A.app, 'cloud-11-community-members');
  // Narrowest Mac window (the app's minimum width): no horizontal overflow. The iPhone layout is checked in e2e-web.mjs.
  await A.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(390, 844));
  await new Promise((r) => setTimeout(r, 400));
  await A.win.getByTestId('community-tab-boards').click();
  await A.win.getByTestId('podium-1').waitFor();
  const overflow = await A.win.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 0, `no horizontal overflow at the narrowest window (${overflow}px)`);
  await shot(A.app, 'cloud-12-community-narrow');
  await A.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 860));
  // Ben sees Ana on the board; after Ana hides her statistics she stays listed but leaves the hour boards.
  const benView = await B.win.evaluate(() => window.api.cloud.cmd('leaderboard', { board: 'week' }));
  assert.deepEqual(benView.rows.map((r) => [r.username, r.me]), [['Ana_R', false]]);
  assert.ok(!JSON.stringify(benView).includes('@'), 'no e-mail in leaderboard data');
  await A.win.evaluate(() => window.api.cloud.cmd('communityProfile', { patch: { share_study: false } }));
  const benAfter = await B.win.evaluate(() => Promise.all([window.api.cloud.cmd('leaderboard', { board: 'all' }), window.api.cloud.cmd('community', { search: 'Ana' })]));
  assert.equal(benAfter[0].rows.length, 0, JSON.stringify(benAfter[0].rows));
  assert.equal(benAfter[1].members[0].stats_hidden, true);
  const nova = await B.win.evaluate(() => window.api.cloud.cmd('leaderboard', { board: 'nova' }));
  assert.equal(nova.rows.length, 0, 'Nova is opt-in');
  log('Community: one-time notice → leaderboard with Ana on the gold podium (0.8 h, server-computed), member list with Ben at zero hours and no e-mails, username change and search; hiding statistics keeps Ana listed but off the boards; Nova stays opt-in');

  assert.deepEqual(errors, []);
  await A.app.close();
  await B.app.close();
  console.log(`\nCloud E2E passed (${step} steps). Auth and email are simulated; the database, RLS and sync functions are the real migrations.`);
} catch (e) {
  console.error('\nCloud E2E FAILED at step', step + 1, '\n', e);
  if (errors.length) console.error(errors);
  for (const [p, a] of apps) await shot(a, 'cloud-FAIL-' + p).catch(() => {});
  process.exitCode = 1;
} finally {
  await fc.stop();
  fs.rmSync(root, { recursive: true, force: true });
  setTimeout(() => process.exit(process.exitCode ?? 0), 500);
}
