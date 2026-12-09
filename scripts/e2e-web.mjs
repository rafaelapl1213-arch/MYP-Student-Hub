// PWA test in an emulated iPhone (WebKit engine isn't available here; Chromium with iPhone viewport/touch is used).
import { chromium, devices } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { assertTestBuild, productionUrl } from './cloud-config.mjs';

const root = path.resolve('dist-web');
assertTestBuild(root); // never test against the production cloud
const prodHost = productionUrl() ? new URL(productionUrl()).host : null;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.wasm': 'application/wasm', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wav': 'audio/wav', '.woff2': 'font/woff2', '.gz': 'application/gzip' };
let swRev = 0; // bumped to simulate a new deployment of the service worker
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (pathname === '/sw.js' && swRev) {
    res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(root, 'sw.js'), 'utf8') + `\n// deployment ${swRev}\n`);
    return;
  }
  const p = path.join(root, pathname);
  const f = fs.existsSync(p) && fs.statSync(p).isFile() ? p : path.join(root, 'index.html');
  res.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(4174);
const shots = path.join('test-results', 'screenshots');
fs.mkdirSync(shots, { recursive: true });
const exe = fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined;
const browser = await chromium.launch(exe ? { executablePath: exe } : {});
const ctx = await browser.newContext({ ...devices['iPhone 13'] });
// Network isolation: only the local test server is reachable; every other request is blocked and counted.
const blocked = [];
await ctx.route('**/*', (route) => {
  const u = new URL(route.request().url());
  if (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
  blocked.push(u.host);
  return route.abort();
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let step = 0;
const log = (m) => console.log(`  ✓ ${++step}. ${m}`);
try {
  await page.goto('http://localhost:4174/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await page.getByPlaceholder('What should we call you?').fill('Ana');
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.locator('[data-page="today"]').waitFor({ timeout: 15000 });
  assert.ok(await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Timetable' }).isVisible(), 'bottom tab bar');
  assert.equal(await page.locator('aside').count(), 0, 'no desktop sidebar on phone');
  await page.screenshot({ path: path.join(shots, 'web-01-today-iphone.png') });
  log('first-run setup in Safari-sized viewport; phone layout with bottom tabs, no sidebar');
  const years = await page.evaluate(async () => (await window.api.db.list('academic_years')).length);
  assert.equal(years, 1);
  await page.getByRole('button', { name: 'Quick add' }).click();
  await page.getByRole('tab', { name: 'Grade' }).click();
  await page.getByLabel('Subject').last().selectOption({ label: 'Chemistry' });
  await page.getByPlaceholder('e.g. Unit 3 test').fill('Moles quiz');
  await page.getByLabel('Criterion A level').selectOption('8');
  await page.getByRole('dialog').getByText('8/8', { exact: true }).waitFor();
  await page.screenshot({ path: path.join(shots, 'web-02-quick-grade-iphone.png') });
  await page.getByRole('button', { name: 'Save grade' }).click();
  log('Quick Add grade on phone: one criterion 8/8 → MYP 7 shown live, saved');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Timetable' }).click();
  await page.getByText('Set up your school timetable').waitFor();
  // Week A / B on a phone: two timetables, the year in A/B rotation; the week bar fits and switches weeks.
  await page.evaluate(async () => {
    const s = await window.api.settings.get();
    const chem = (await window.api.db.list('subjects')).find((x) => x.name === 'Chemistry');
    const mk = (week, label) => window.api.db.create('timetables', { name: `Week ${week}`, week, confirmed: true, academic_year_id: s.active_year_id, columns: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], rows: [{ id: 'r1', label: 'P1', start: '08:00', end: '08:50', kind: 'lesson' }], cells: [0, 1, 2, 3, 4].map((col) => ({ col, row: 0, kind: 'lesson', subject_id: chem.id, label })) });
    await mk('A', 'Chem lab A');
    await mk('B', 'Chem theory B');
    const d = new Date(); const day = (d.getDay() + 6) % 7; d.setDate(d.getDate() - day);
    await window.api.db.update('academic_years', s.active_year_id, { schedule: { mode: 'ab', reference_monday: d.toISOString().slice(0, 10), reference_week: 'A', holidays: 'continue', overrides: [] } });
  });
  const bar = page.getByTestId('week-bar');
  await bar.getByText('Current school week:').waitFor();
  await bar.getByRole('tab', { name: /Week B/ }).click();
  await page.getByText('Chem theory B').first().waitFor();
  await bar.getByRole('tab', { name: /Week A/ }).click();
  await page.getByText('Chem lab A').first().waitFor();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `no horizontal page scroll on phone (${overflow}px)`);
  const bb = await bar.boundingBox(); const vw = page.viewportSize().width;
  assert.ok(bb.x >= 0 && bb.x + bb.width <= vw + 1, 'week bar fits the phone width');
  await page.screenshot({ path: path.join(shots, 'web-03b-week-ab-iphone.png') });
  log('Week A / B on phone: week bar fits, current week shown, switching weeks shows each week\'s lessons');
  await page.getByRole('button', { name: 'Quick add' }).click();
  await page.getByRole('tab', { name: 'Meeting' }).click();
  await page.getByPlaceholder(/Anything/).fill('Study group with friends');
  await page.getByLabel('Start time').fill('16:00');
  await page.getByRole('button', { name: '45 min' }).click();
  await page.getByRole('button', { name: 'Schedule meeting' }).click();
  const toastEl = page.getByText('Meeting scheduled');
  await toastEl.waitFor();
  const tb = await toastEl.boundingBox();
  const nb = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
  assert.ok(tb.y + tb.height <= nb.y + 1, `toast (${tb.y + tb.height}) stays above the bottom tabs (${nb.y})`);
  const m = await page.evaluate(async () => (await window.api.db.list('events')).find((e) => e.title === 'Study group with friends'));
  assert.equal(m.end.slice(11), '16:45');
  await page.screenshot({ path: path.join(shots, 'web-03c-meeting-iphone.png') });
  log('Quick Add meeting on phone (free title, 16:00 + 45 min); toast stays above the bottom tabs');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Grades' }).click();
  await page.getByText('Chemistry').first().waitFor();
  await page.screenshot({ path: path.join(shots, 'web-03-grades-iphone.png') });
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
  await page.getByText('Account & Sync').waitFor();
  // Account: this test build has no built-in cloud, so it says so honestly; a custom project lives under Advanced.
  await page.getByText('Account & Sync').click();
  await page.getByTestId('cloud-mode').getByText('Local only').waitFor();
  await page.getByTestId('no-cloud').waitFor();
  assert.equal(await page.getByLabel('Email').count(), 0, 'no sign-in form without a cloud');
  await page.getByTestId('qr').waitFor(); // iPhone link + QR (falls back to this page's own address on the web)
  await page.getByTestId('advanced-cloud').locator('summary').click();
  await page.getByLabel('Publishable (anon) key').fill('sb_secret_abcdefghijklmnopqrstuvwxyz');
  await page.getByLabel('Project URL').fill('https://abcdefghijkl.supabase.co');
  await page.getByText(/SECRET key/).waitFor();
  await page.getByLabel('Publishable (anon) key').fill('sb_publishable_abcdefghijklmnopqrstuvwxyz');
  await page.getByRole('button', { name: 'Use this project' }).click();
  await page.getByTestId('cloud-mode').getByText('Custom project').waitFor();
  await page.getByLabel('Email').waitFor();
  await page.screenshot({ path: path.join(shots, 'web-05-account-iphone.png') });
  await page.getByRole('button', { name: 'Remove custom project' }).click();
  await page.getByRole('button', { name: 'Switch', exact: true }).click();
  await page.getByTestId('cloud-mode').getByText('Local only').waitFor();
  assert.equal((await page.evaluate(async () => (await window.api.db.list('assessments')).length)), 1, 'switching projects never deletes local data');
  log('Account: honest "local only" state, iPhone QR, custom project under Advanced (secret key refused), switch back keeps data');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
  await page.getByText('AI Assistant', { exact: true }).click();
  await page.getByTestId('assistant').waitFor();
  assert.equal(await page.getByRole('radio', { name: /Local AI/ }).count() + await page.getByRole('button', { name: /^Local AI$/ }).count(), 0, 'no Ollama option on iPhone');
  await page.getByLabel('Message').fill('What deadlines are approaching?');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByText('Rule-based').first().waitFor();
  log('AI Assistant on phone (from More): offline answers work; no Local AI option');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
  await page.getByText('Study', { exact: true }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForTimeout(1200);
  assert.equal((await page.evaluate(() => window.api.timer.get())).status, 'running');
  await page.screenshot({ path: path.join(shots, 'web-04-study-iphone.png') });
  log('timetable, grades, More and study timer work on phone');
  // reload: data persists in IndexedDB, timer still running from its timestamps
  await page.reload();
  await page.locator('[data-page="today"]').waitFor({ timeout: 15000 });
  const st = await page.evaluate(async () => ({ g: (await window.api.db.list('assessments')).length, t: (await window.api.timer.get()).status }));
  assert.deepEqual(st, { g: 1, t: 'running' });
  log('reload keeps data (IndexedDB) and the running timer (timestamps)');

  // 2.2.2 iPhone layout: compact companions, collapsible details, closable overlays, no sideways scrolling anywhere.
  const tabsNav = page.getByRole('navigation', { name: 'Main' });
  const noOverflow = async (where) => {
    const o = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, main: (() => { const m = document.getElementById('main-scroll'); return m ? m.scrollWidth - m.clientWidth : 0; })() }));
    assert.ok(o.doc <= 1 && o.main <= 1, `no horizontal overflow on ${where} (${JSON.stringify(o)})`);
  };
  await tabsNav.getByRole('button', { name: 'Today' }).click();
  const atlasMini = page.getByTestId('atlas-mini');
  await atlasMini.waitFor();
  assert.equal(await atlasMini.getAttribute('data-compact'), 'true', 'compact companion card on phone');
  const cardBox = await atlasMini.boundingBox();
  assert.ok(cardBox.height < 180, `compact card is short (${cardBox.height}px)`);
  const toggle = page.getByTestId('atlas-details-toggle');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  { const tb = await toggle.boundingBox(); assert.ok(tb.height >= 43.5, `details toggle is a 44 px target (${tb.height})`); }
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.match(await page.getByTestId('atlas-details').innerText(), /rank · form 1 of 26/);
  await page.getByTestId('companions-widget').screenshot({ path: path.join(shots, 'web-06-companions-iphone.png') });
  await toggle.click();
  assert.equal(await page.getByTestId('atlas-details').count(), 0, 'details fold away again');
  const ib = await page.getByTestId('inspect-atlas').boundingBox();
  assert.ok(ib.width >= 43.5 && ib.height >= 43.5, 'inspect button is a 44 px target');
  await page.getByTestId('inspect-atlas').tap();
  await page.getByTestId('inspect').waitFor();
  await noOverflow('the inspect view');
  await page.getByTestId('inspect').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.screenshot({ path: path.join(shots, 'web-07-inspect-iphone.png') });
  await page.getByTestId('inspect-close').tap();
  await page.getByTestId('inspect').waitFor({ state: 'detached' });
  await page.getByTestId('inspect-nova').tap();
  await page.getByTestId('inspect-done').tap();
  await page.getByTestId('inspect').waitFor({ state: 'detached' });
  log('iPhone companions: compact cards, details fold with aria-expanded, 44 px targets; inspect view closes with the X (after scrolling) and with Close');
  // Every main page fits the width, including the Community page (reached from More).
  for (const tab of ['Today', 'Timetable', 'Tasks', 'Grades', 'More']) {
    await tabsNav.getByRole('button', { name: tab }).click();
    await page.waitForTimeout(250);
    await noOverflow(tab);
  }
  await page.getByTestId('more-community').click();
  await page.locator('[data-page="community"]').waitFor();
  await noOverflow('Community');
  await page.screenshot({ path: path.join(shots, 'web-08-community-iphone.png') });
  // Modals close with a visible 44 px X on phone.
  await page.getByRole('button', { name: 'Quick add' }).click();
  const mc = page.getByTestId('modal-close').last();
  const mcb = await mc.boundingBox();
  assert.ok(mcb.width >= 43.5 && mcb.height >= 43.5, `modal close is a 44 px target (${mcb.width})`);
  await mc.tap();
  await page.waitForTimeout(200);
  assert.equal(await page.getByTestId('modal-close').count(), 0, 'modal closed by its X');
  log('every main page and Community fit the iPhone width; modals close with a 44 px X');
  // Dark mode.
  await page.evaluate(() => window.api.settings.set({ appearance: { theme: 'dark' } }));
  await tabsNav.getByRole('button', { name: 'Today' }).click();
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
  await noOverflow('Today (dark)');
  await page.screenshot({ path: path.join(shots, 'web-09-today-dark-iphone.png') });
  await page.evaluate(() => window.api.settings.set({ appearance: { theme: 'system' } }));
  // Landscape: still the phone layout (bottom tabs, no sidebar), nothing sideways.
  const land = await browser.newContext({ ...devices['iPhone 13 landscape'] });
  await land.route('**/*', (route) => { const u = new URL(route.request().url()); return u.hostname === 'localhost' || u.protocol === 'data:' || u.protocol === 'blob:' ? route.continue() : route.abort(); });
  const lp = await land.newPage();
  lp.on('pageerror', (e) => errors.push('landscape: ' + e.message));
  await lp.goto('http://localhost:4174/');
  await lp.getByRole('button', { name: 'Get started' }).click();
  await lp.getByPlaceholder('What should we call you?').fill('Lia');
  for (let i = 0; i < 3; i++) await lp.getByRole('button', { name: 'Continue' }).click();
  await lp.getByRole('button', { name: 'Finish setup' }).click();
  await lp.locator('[data-page="today"]').waitFor({ timeout: 15000 });
  assert.equal(await lp.locator('aside').count(), 0, 'no sidebar in landscape');
  assert.ok(await lp.getByRole('navigation', { name: 'Main' }).isVisible(), 'bottom tabs in landscape');
  const lo = await lp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(lo <= 1, `no horizontal overflow in landscape (${lo})`);
  await lp.screenshot({ path: path.join(shots, 'web-10-today-landscape-iphone.png') });
  await land.close();
  log('dark mode and landscape: phone layout kept, no horizontal overflow');
  // offline: service worker serves the app shell
  await page.waitForTimeout(1500);
  await ctx.setOffline(true);
  await page.reload();
  await page.locator('[data-page="today"]').waitFor({ timeout: 15000 });
  const off = await page.evaluate(async () => (await window.api.db.list('assessments')).length);
  assert.equal(off, 1);
  await ctx.setOffline(false);
  log('works offline after the first visit (service worker cache + local data)');
  // A new deployment: the new worker installs and WAITS; the page keeps running until the student taps Reload.
  const ctrl0 = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL);
  assert.ok(ctrl0, 'page is controlled by the service worker');
  swRev = 1;
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await page.getByTestId('update-ready').waitFor({ timeout: 15000 });
  const waitingState = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return { waiting: !!r.waiting, active: !!r.active }; });
  assert.deepEqual(waitingState, { waiting: true, active: true }, 'new worker waits instead of taking over');
  const box = await page.getByTestId('update-ready').boundingBox();
  const tabs = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
  assert.ok(box.y + box.height <= tabs.y, 'update banner sits above the bottom tabs');
  await page.screenshot({ path: path.join(shots, 'web-03-update-ready-iphone.png') });
  const nav = page.waitForEvent('framenavigated', { timeout: 15000 });
  await page.getByTestId('update-reload').click();
  await nav;
  await page.locator('[data-page="today"]').waitFor({ timeout: 15000 });
  const after = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return { waiting: !!r.waiting, g: (await window.api.db.list('assessments')).length }; });
  assert.deepEqual(after, { waiting: false, g: 1 });
  assert.equal(await page.getByTestId('update-ready').count(), 0);
  log('new deployment: worker waits, "A new version is ready" above the tabs; Reload to update activates it and reloads once; data kept');
  const manifest = await (await fetch('http://localhost:4174/manifest.webmanifest')).json();
  assert.equal(manifest.display, 'standalone');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /apple-mobile-web-app-capable/);
  assert.match(html, /https:\/\/\*\.supabase\.co/);
  const connect = html.match(/connect-src ([^;]+);/)[1].split(' ').filter((x) => /^https?:|^wss:/.test(x)).sort();
  assert.deepEqual(connect, ['https://*.supabase.co', 'https://api.groq.com', 'https://api.mistral.ai', 'https://generativelanguage.googleapis.com', 'https://openrouter.ai', 'wss://*.supabase.co']);
  log('manifest (standalone) + iOS Home Screen meta + CSP allowing only Supabase and the four free AI presets');
  assert.ok(!prodHost || !blocked.includes(prodHost), 'the production cloud was never contacted');
  if (errors.length) throw new Error('Page errors: ' + errors.join(' | '));
  log(`no page errors; network isolated (blocked outside hosts: ${[...new Set(blocked)].join(', ') || 'none'})`);
  console.log(`\nWeb/PWA E2E passed (${step} checks).`);
} catch (e) {
  console.error('WEB E2E FAILED at step', step + 1, e);
  await page.screenshot({ path: path.join(shots, 'web-zz-failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
