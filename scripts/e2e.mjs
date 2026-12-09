// End-to-end test of the REAL Electron app (built output), starting from a real v1.0.0 database.
// Usage: npm run build && npm run test:e2e   (Linux without display: xvfb-run -a npm run test:e2e)
import { _electron as electron, chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { assertTestBuild, productionUrl } from './cloud-config.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myp e2e ñ '));
const dataDir = path.join(root, 'MYP Student Hub');
fs.mkdirSync(path.join(dataDir, 'Resources'), { recursive: true });
fs.copyFileSync('tests/fixtures/v1.0.0-populated.sqlite', path.join(dataDir, 'myp-student-hub.sqlite'));
for (const f of fs.readdirSync('tests/fixtures/v1-resources')) fs.copyFileSync(path.join('tests/fixtures/v1-resources', f), path.join(dataDir, 'Resources', f));
const shots = process.env.SHOTS_DIR || path.join('test-results', 'screenshots');
fs.mkdirSync(shots, { recursive: true });
// MYP_E2E_EXECUTABLE=path/to/packaged/binary runs the same checks against a packaged build (assets inside app.asar).
const packaged = process.env.MYP_E2E_EXECUTABLE || null;

// Never test against the production cloud: refuse a build (or packaged app) that embeds it.
if (packaged) {
  const asar = path.join(path.dirname(packaged), 'resources', 'app.asar');
  const prod = productionUrl();
  if (prod && fs.existsSync(asar) && fs.readFileSync(asar).includes(Buffer.from(new URL(prod).host))) throw new Error('The packaged app embeds the production cloud project. Build it with MYP_CLOUD=off (npm run dist:linux-dir:e2e).');
} else {
  assertTestBuild('dist'); assertTestBuild('dist-electron');
}
const args = [...(process.platform === 'linux' ? ['--no-sandbox'] : []), ...(packaged ? [] : ['.'])];
const env = { ...process.env, MYP_DATA_DIR: dataDir, MYP_TEST: '1' };
delete env.NODE_OPTIONS;
const errors = [];
let step = 0;
let currentApp = null;
const log = (m) => console.log(`  ✓ ${++step}. ${m}`);
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const go = (win, label) => win.locator('aside').getByRole('button', { name: new RegExp('^' + esc(label)) }).first().click();

async function launch(extraEnv = {}) {
  const app = await electron.launch({ args, env: { ...env, ...extraEnv }, ...(packaged ? { executablePath: packaged } : {}) });
  currentApp = app;
  const win = await app.firstWindow();
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  win.on('console', (m) => m.type() === 'error' && !/Autofill|DevTools|Electron Security Warning|favicon/.test(m.text()) && errors.push('console: ' + m.text()));
  await win.waitForLoadState('domcontentloaded');
  return { app, win };
}
const shot = async (_w, name) => {
  await new Promise((r) => setTimeout(r, 250)); // capturePage can return the previous frame under Xvfb
  const b64 = await currentApp.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(b64, 'base64'));
};
/** Make the next native "open file" dialog return this path (the main process is driven directly). */
const stubOpen = (app, file) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, file);

async function renderPng(html, w, h, out) {
  const exe = fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined;
  const b = await chromium.launch(exe ? { executablePath: exe } : {});
  const p = await b.newPage({ viewport: { width: w, height: h } });
  await p.setContent(html);
  await p.screenshot({ path: out });
  await b.close();
}

try {
  const ttHtml = fs.readFileSync('tests/fixtures/synthetic-timetable.html', 'utf8');
  const ttPng = path.join(root, 'timetable screenshot.png');
  await renderPng(ttHtml, 1300, 720, ttPng);
  const reportPng = path.join(root, 'Informe Semestre 1.png');
  await renderPng(`<body style="font-family:Arial;padding:30px;width:700px"><h2 style="color:#843">Progress summary for subjects</h2>${[['Mathematics', 6, 3, 'Ana Ruiz'], ['Chemistry', 7, 3, 'Laura Smith-Jones'], ['Physics', 6, 4, 'Peter McDonald'], ['History', 5, 3, 'Héctor Martínez']].map(([s, g, e, t]) => `<div style="display:flex;border-bottom:1px solid #ddd;padding:14px 0"><div style="flex:1"><b style="font-size:20px">${s}</b><div style="color:#777;font-size:16px;margin-top:6px">${t}</div></div><div style="width:80px;font-size:20px">${g}</div><div style="width:60px;font-size:20px">${e}</div></div>`).join('')}</body>`, 800, 560, reportPng);

  console.log('E2E v2: upgrading a real v1.0.0 database in', dataDir);
  let { app, win } = await launch();

  // --- upgrade from v1 ---
  await win.getByText('Updated to MYP Student Hub 2.0').waitFor({ timeout: 15000 });
  const backups = fs.readdirSync(path.join(dataDir, 'Backups'));
  assert.ok(backups.some((b) => /^pre-migration-schema2-to-\d+-.*\.sqlite$/.test(b)), 'pre-migration backup exists');
  await shot(win, '01-migration-notice');
  await win.getByRole('button', { name: 'Got it' }).click();
  const counts = await win.evaluate(() => window.api.db.counts());
  for (const [t, n] of Object.entries({ subjects: 11, assignments: 5, assessments: 6, notes: 1, resources: 2, flashcards: 1, quizzes: 1, exams: 1, focus_logs: 1, study_sessions: 2 })) assert.equal(counts[t], n, `${t} preserved`);
  assert.equal(counts.academic_years, 1);
  const res = await win.evaluate(() => window.api.db.get('resources', 'r-1'));
  assert.equal(res.original_name, 'Task sheet ñ.pdf');
  log(`v1 data upgraded in place: all records kept, verified pre-migration backup ${backups.find((b) => b.startsWith('pre-migration'))}`);

  // --- Today ---
  await win.locator('[data-page="today"]').waitFor();
  await win.getByText('Test Student').first().waitFor();
  await shot(win, '02-today');
  log('Today dashboard renders for the migrated profile');

  // --- review migrated records: bulk classify ---
  await go(win, 'Grades');
  await win.getByRole('tab', { name: /Needs review/ }).click();
  await win.getByText(/Version 1 did not record that/).waitFor();
  await win.getByRole('checkbox').first().click();
  await win.getByRole('button', { name: 'Mark summative' }).click();
  await win.waitForTimeout(500);
  const left = await win.evaluate(async () => (await window.api.db.list('assessments')).filter((a) => a.source === 'assessment' && a.classification === 'unclassified').length);
  assert.equal(left, 0);
  log('Needs review: migrated records bulk-classified as summative');
  // 2.2.0: Grades opens on the GPA Overview; the subject grades live under Current Semester.
  await go(win, 'Grades');
  await win.getByTestId('gpa-overview').waitFor();
  await win.getByRole('tab', { name: 'Current Semester' }).click();
  await win.getByTestId('semester-title').waitFor();
  assert.match(await win.getByTestId('semester-title').innerText(), /^Semester 1/);
  await win.getByRole('tab', { name: 'Compact table' }).click();
  await win.getByTestId('semester-table').waitFor();
  await shot(win, '03-grades');
  const mathsRow = await win.locator('tr', { hasText: 'Mathematics' }).first().innerText();
  assert.match(mathsRow, /\d+\/32/);
  // The configured estimate (most recent level per criterion) is unchanged on the subject page:
  // Maths: A latest 6 (Unit 1), B 7, C 6 (investigation), D 5 → 24/32 → MYP 6
  await win.locator('tr', { hasText: 'Mathematics' }).first().click();
  await win.getByText('Total 24/32').first().waitFor();
  log(`Grades convert with the school table (Mathematics 24/32 → 6; average view: ${mathsRow.replace(/\s+/g, ' ').trim()})`);

  // --- grade entry with live conversion ---
  await win.evaluate(() => document.activeElement?.blur());
  await win.locator('aside').getByRole('button', { name: /Quick Add/ }).click();
  await win.getByRole('tab', { name: 'Grade' }).click();
  await win.getByLabel('Subject').last().selectOption({ label: 'Physics' });
  await win.getByPlaceholder('e.g. Unit 3 test').fill('Forces test');
  await win.getByLabel('Criterion A level').selectOption('7');
  await win.getByLabel('Criterion B level').selectOption('6');
  await win.getByRole('dialog').getByText('13/16', { exact: true }).waitFor();
  await win.getByRole('dialog').getByText('9.0', { exact: true }).waitFor();
  await shot(win, '04-grade-entry');
  await win.getByRole('button', { name: 'Save grade' }).click();
  await win.waitForTimeout(400);
  log('Grade entry shows 13/16 → MYP 6 · MINED 9.0 · A · GPA 4.0 live, and saves');

  // --- timetable import through the real OCR pipeline ---
  await stubOpen(app, ttPng);
  await go(win, 'Timetable');
  await win.getByRole('button', { name: 'Set up timetable' }).click();
  await win.getByRole('heading', { name: 'Set up your timetable' }).waitFor();
  await win.getByRole('button', { name: /No — the same timetable/ }).click();
  await win.getByRole('button', { name: 'Choose file…' }).click();
  await win.getByText(/Extracted ·/).waitFor({ timeout: 120000 });
  await shot(win, '05-timetable-review');
  // Match unmatched labels if any, then save
  await win.getByRole('button', { name: 'Confirm and save' }).click();
  const anyway = win.getByRole('button', { name: 'Save anyway' });
  if (await anyway.isVisible().catch(() => false)) await anyway.click();
  await win.getByText('Interactive', { exact: true }).waitFor({ timeout: 10000 });
  const tt = await win.evaluate(async () => (await window.api.db.list('timetables'))[0]);
  assert.equal(tt.columns.length, 5);
  assert.ok(tt.cells.some((c) => c.label === 'Chemistry' && c.rowspan === 2), 'double period kept');
  assert.ok(tt.source_resource_id, 'original document stored');
  await shot(win, '06-timetable');
  log(`timetable imported in-app with OCR: ${tt.columns.length} days × ${tt.rows.length} rows, double period kept, original stored`);

  // --- Modal typing regression ---
  await go(win, 'Settings');
  await win.getByText('Data & backups', { exact: true }).click();
  await win.getByRole('button', { name: /Erase all data|Erase everything/ }).first().click();

  const focusDialog = win.getByRole('dialog', { name: 'Erase all data?' });
  const focusInput = focusDialog.getByLabel('Confirmation text');
  const dangerButton = focusDialog.getByRole('button', { name: 'Erase everything' });

  await focusInput.waitFor();
  await win.waitForTimeout(100);
  await focusInput.click();

  assert.ok(await dangerButton.isDisabled());

  const phrase = 'DELETE ALL MY DATA';
  let entered = '';

  for (const letter of phrase) {
    await win.keyboard.type(letter);
    await win.waitForTimeout(60);
    entered += letter;
    assert.equal(await focusInput.inputValue(), entered);
    assert.ok(await focusInput.evaluate(el => document.activeElement === el), 'Input retained focus');
  }

  assert.ok(await dangerButton.isEnabled());
  await win.keyboard.press('Escape');
  await focusDialog.waitFor({ state: 'hidden' });

  await go(win, 'Timetable');
  log('Modal typing regression: all characters retained, confirmation protected, Escape works');

  // --- Timetable typing regression ---
  await win.getByRole('button', { name: /^Edit / }).first().click();
  const headingInput = win.getByLabel('Column 1 heading');
  await headingInput.waitFor();
  await win.waitForTimeout(100);
  await headingInput.fill('');
  await headingInput.click();

  let headingText = '';
  for (const letter of 'Monday Test') {
    await win.keyboard.type(letter);
    await win.waitForTimeout(60);
    headingText += letter;
    assert.equal(await headingInput.inputValue(), headingText);
    assert.ok(await headingInput.evaluate(el => document.activeElement === el));
  }

  await win.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await headingInput.waitFor({ state: 'hidden' });

  const unchangedTT = await win.evaluate(async id => window.api.db.get('timetables', id), tt.id);
  assert.deepEqual(unchangedTT.columns, tt.columns);
  log('Timetable typing regression: all characters retained and Cancel preserves the timetable');

  // --- quick add assessment on a timetable period → highlight ---
  const slot = await win.evaluate(async (id) => {
    const t = await window.api.db.get('timetables', id);
    const subj = (await window.api.db.list('subjects')).find((s) => s.name === 'Physics');
    const today = new Date();
    for (let i = 0; i < 14; i++) {
      const d = new Date(today.getTime() + i * 86400000);
      const wd = d.getDay();
      const col = t.rotation.weekdays.indexOf(wd);
      if (col < 0) continue;
      const cell = t.cells.find((c) => c.col === col && c.subject_id === subj.id);
      if (cell) return { date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, col, row: cell.row, subj: subj.id, tt: t.id };
    }
    return null;
  }, tt.id);
  assert.ok(slot, 'a Physics lesson exists in the imported timetable');
  await win.evaluate(async (s) => window.api.db.create('assignments', { title: 'Physics test — Criterion B', subject_id: s.subj, classification: 'summative', format: 'test', due_date: s.date, timetable_slot: `${s.tt}:${s.col}:${s.row}` }), slot);
  await win.getByText('Physics test — Criterion B').first().waitFor({ timeout: 8000 }).catch(async () => { await win.getByRole('button', { name: 'Next week', exact: true }).click(); await win.getByText('Physics test — Criterion B').first().waitFor({ timeout: 8000 }); });
  log('summative assessment on a timetable period is highlighted in the interactive timetable');

  // --- Week A / Week B: assign the existing timetable to Week A, then import Week B separately ---
  await go(win, 'Timetable');
  await win.getByTestId('week-bar').getByRole('button', { name: 'Advanced' }).click();
  const rot = win.getByRole('dialog', { name: 'Advanced timetable options' });
  await rot.getByRole('tab', { name: 'Week A / Week B' }).click();
  await rot.getByRole('button', { name: 'Week A', exact: true }).click();
  await rot.getByLabel(`Week for ${tt.name}`).selectOption('A');
  await rot.getByRole('button', { name: 'Save' }).click();
  await rot.waitFor({ state: 'hidden' });
  await win.getByTestId('week-bar').getByText('Current school week:').waitFor();
  await win.getByTestId('week-bar').getByRole('tab', { name: /Week B/ }).click();
  await win.getByText('No Week B timetable yet').waitFor();
  await stubOpen(app, ttPng);
  await win.getByRole('button', { name: 'Add Week B' }).first().click();
  await win.getByRole('heading', { name: 'Add Week B' }).waitFor();
  await win.getByRole('button', { name: 'Choose file…' }).click();
  await win.getByText(/Extracted ·/).waitFor({ timeout: 120000 });
  await win.getByRole('button', { name: 'Confirm and save' }).click();
  if (await win.getByRole('button', { name: 'Save anyway' }).isVisible().catch(() => false)) await win.getByRole('button', { name: 'Save anyway' }).click();
  await win.getByText('Interactive', { exact: true }).waitFor({ timeout: 10000 });
  const ab = await win.evaluate(async () => { const s = await window.api.settings.get(); return { tts: await window.api.db.list('timetables'), year: await window.api.db.get('academic_years', s.active_year_id) }; });
  const ttA = ab.tts.find((t) => t.id === tt.id);
  const ttB = ab.tts.find((t) => t.id !== tt.id);
  assert.equal(ab.tts.length, 2, 'Week B added, nothing replaced');
  assert.equal(ttA.week, 'A');
  assert.equal(ttA.valid_to ?? null, null, 'importing Week B did not end Week A');
  assert.equal(ttA.active, true);
  assert.deepEqual(ttA.cells, tt.cells, 'Week A cells unchanged');
  assert.equal(ttA.source_resource_id, tt.source_resource_id, 'Week A keeps its own original');
  assert.equal(ttB.week, 'B');
  assert.ok(ttB.source_resource_id && ttB.source_resource_id !== tt.source_resource_id, 'Week B has its own original');
  assert.equal(ab.year.schedule.mode, 'ab');
  await win.getByTestId('week-bar').getByRole('tab', { name: /Week B/ }).waitFor();
  assert.equal(await win.getByTestId('week-bar').getByText('none yet').count(), 0);
  // The grid's dates are Monday–Friday of the shown week, in order, whatever week it is (2.1.0 date bug).
  const heads = await win.locator('thead th').allInnerTexts();
  const want = await win.evaluate(() => { const d = new Date(); const day = (d.getDay() + 6) % 7; const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() - day); return [0, 1, 2, 3, 4].map((i) => { const x = new Date(m.getFullYear(), m.getMonth(), m.getDate() + i); return x.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', ''); }); });
  const curLetter = ab.year.schedule.reference_week;
  await win.getByTestId('week-bar').getByRole('tab', { name: new RegExp(`Week ${curLetter}`) }).click();
  const heads2 = (await win.locator('thead th').allInnerTexts()).slice(1).map((h) => h.split('\n').pop().trim());
  assert.deepEqual(heads2, want, `week grid dates are this week's Monday–Friday (${heads2.join(' | ')})`);
  void heads;
  await shot(win, '06b-timetable-week-ab');
  log('Week A/B: existing timetable assigned to Week A without re-upload; Week B imported separately with its own original; Week A untouched');

  // --- click-to-schedule: a meeting during a break, any title, no subject; date-specific purple overlay ---
  await win.getByText('Interactive', { exact: true }).click();
  const breakCell = win.locator('td button[aria-label*="Break" i]').nth(2);
  await breakCell.click();
  await win.getByTestId('schedule-here').getByRole('button', { name: 'Meeting', exact: true }).click();
  await win.getByPlaceholder(/Anything/).fill('Chat with Lucía about the student council');
  await win.getByLabel('Start time').fill('08:55');
  await win.getByLabel('End time').fill('09:05');
  await shot(win, '07a-meeting-quick-add');
  await win.getByRole('button', { name: 'Schedule meeting' }).click();
  await win.locator('td button[data-highlight="meeting"]').first().waitFor({ timeout: 8000 });
  const mtg = await win.evaluate(async () => (await window.api.db.list('events')).find((e) => e.title === 'Chat with Lucía about the student council'));
  assert.equal(mtg.kind, 'meeting');
  assert.equal(mtg.subject_id, null);
  assert.equal(mtg.start.slice(11), '08:55');
  assert.equal(mtg.end.slice(11), '09:05');
  assert.equal(await win.locator('td button[data-highlight="meeting"]').count(), 1, 'only that date\'s break is highlighted, not every break');
  // after school, on the same date: shown in its own row without inventing a period
  await win.evaluate(async (d) => window.api.db.create('events', { title: 'Student council', kind: 'meeting', start: `${d}T15:30`, end: `${d}T16:15` }), mtg.start.slice(0, 10));
  await win.getByText('After school', { exact: true }).waitFor({ timeout: 8000 });
  await win.waitForTimeout(600);
  await shot(win, '07b-timetable-overlays');
  log('click-to-schedule: break-time meeting with a free title and exact times; only that date is highlighted; after-school meeting in its own row');

  // --- one list for every category; Change type is reversible ---
  await go(win, 'Tasks');
  await win.getByRole('tab', { name: /^Meetings/ }).click();
  await win.getByRole('tab', { name: 'Upcoming' }).click();
  await win.getByTestId('agenda').getByText('Chat with Lucía about the student council').click();
  await win.getByLabel('Change type to').selectOption('task');
  await win.getByRole('button', { name: 'Change', exact: true }).click();
  await win.getByRole('button', { name: 'Undo change' }).waitFor();
  let conv = await win.evaluate(async () => ({ e: (await window.api.db.list('events')).find((e) => e.title.startsWith('Chat with Lucía')), t: (await window.api.db.list('assignments')).find((a) => a.title.startsWith('Chat with Lucía')) }));
  assert.ok(conv.e.converted_to && conv.t.item_type === 'task', 'converted to a task; original kept hidden');
  await win.getByRole('button', { name: 'Undo change' }).click();
  await win.waitForTimeout(500);
  conv = await win.evaluate(async () => ({ e: (await window.api.db.list('events')).find((e) => e.title.startsWith('Chat with Lucía')), t: (await window.api.db.list('assignments')).find((a) => a.title.startsWith('Chat with Lucía')) }));
  assert.equal(conv.e.converted_to, null);
  assert.equal(conv.t, undefined);
  await win.keyboard.press('Escape');
  await shot(win, '07c-tasks-meetings');
  log('Tasks & Calendar lists meetings separately; meeting → task → undo restores the meeting exactly');

  // --- Grades to verify: 27/32 is one point below Grade 7; amber, never changes evidence ---
  const phys = await win.evaluate(async () => (await window.api.db.list('subjects')).find((s) => s.name === 'Physics').id);
  await win.evaluate(async (sid) => window.api.db.create('assessments', { subject_id: sid, title: 'Kinematics test', date: new Date().toISOString().slice(0, 10), classification: 'summative', levels: { A: 7, B: 7, C: 7, D: 6 } }), phys);
  await go(win, 'Grades');
  await win.getByRole('tab', { name: 'Current Semester' }).click(); // 2.2.0: verification lives with the semester's grades
  const gtv = win.getByTestId('grades-to-verify');
  await gtv.getByText('One point below next grade boundary').first().waitFor({ timeout: 8000 });
  await gtv.locator('[data-subject="Physics"]').getByText(/one criterion point below a Grade 7/).waitFor();
  await win.waitForTimeout(700); // let the page transition finish so the screenshot isn't faded
  await shot(win, '08a-grades-to-verify');
  await gtv.locator('[data-subject="Physics"]').getByRole('button', { name: 'Mark as discussed' }).click();
  await win.waitForTimeout(400);
  const gc = await win.evaluate(async () => (await window.api.db.list('grade_checks'))[0]);
  assert.equal(gc.status, 'discussed');
  const activeSem = await win.evaluate(async () => { const s = await window.api.settings.get(); return (await window.api.db.get('academic_years', s.active_year_id)).active_semester_id; });
  assert.ok(activeSem && gc.period_id === activeSem, 'the check is tied to the current semester');
  const lv = await win.evaluate(async () => (await window.api.db.list('assessments')).find((a) => a.title === 'Kinematics test').levels);
  assert.deepEqual(lv, { A: 7, B: 7, C: 7, D: 6 }, 'recorded levels untouched');
  log('Grades to verify: Physics 27/32 flagged one point below Grade 7 (amber); marked as discussed; evidence unchanged');

  // --- AI Assistant: primary nav, contextual entry, per-message context with preview, saved conversations ---
  const navNames = await win.locator('aside').getByRole('button').allInnerTexts();
  const iG = navNames.findIndex((n) => /^Grades/.test(n.trim())), iA = navNames.findIndex((n) => /AI Assistant/.test(n));
  assert.ok(iG >= 0 && iA === iG + 1, `AI Assistant follows Grades in the main nav (${navNames.join(' | ')})`);
  await gtv.getByRole('button', { name: /Show handled/ }).click(); // Physics was marked as discussed above
  await gtv.locator('[data-subject="Physics"]').getByRole('button', { name: 'Prepare with AI' }).click();
  await win.getByTestId('assistant').waitFor();
  assert.match(await win.getByLabel('Message').inputValue(), /Physics teacher/);
  await win.getByTestId('ai-setup').getByText(/Cloud AI chat is off/).waitFor(); // nothing set up → honest setup card, nothing sent
  // Offline assistant always works and is saved as a conversation.
  await win.getByTestId('ai-setup').getByRole('button', { name: 'Use Offline' }).click();
  await win.getByLabel('Message').fill('Which assignments are overdue?');
  await win.getByRole('button', { name: 'Send' }).click();
  await win.getByText('Rule-based').first().waitFor();
  // Cloud AI with the student's own key: only ticked records are sent, shown in the preview first.
  await win.evaluate(async () => { await window.api.settings.set({ ai_cloud: { consent_chat: true, enabled: true, preset: 'custom', base_url: 'https://127.0.0.1:9/v1', model: 'test' } }); await window.api.secret.set('ai_cloud_key', 'test-key-not-real'); });
  await go(win, 'Grades');
  await win.getByRole('tab', { name: 'Current Semester' }).click();
  await gtv.getByRole('button', { name: /Show handled/ }).click(); // Physics was marked as discussed above
  await gtv.locator('[data-subject="Physics"]').getByRole('button', { name: 'Prepare with AI' }).click();
  await win.getByTestId('ai-context').waitFor();
  await win.getByRole('button', { name: /Preview what is sent/ }).click();
  const aiPrev = await win.getByTestId('ai-preview').innerText();
  assert.match(aiPrev, /Subject: Physics/);
  assert.match(aiPrev, /Grades the student plans to verify/);
  assert.doesNotMatch(aiPrev, /Today’s timetable|Overdue:/, 'unticked parts are not in the preview');
  await shot(win, '09a-ai-assistant-preview');
  await win.getByRole('button', { name: 'Send' }).click();
  await win.getByText(/⚠️/).waitFor({ timeout: 15000 }); // unreachable fake provider → clear error, no crash
  const convs = await win.evaluate(async () => window.api.db.list('ai_conversations'));
  assert.equal(convs.length, 2);
  const cloudConv = convs.find((c) => c.provider === 'cloud');
  assert.deepEqual(cloudConv.messages[0].context.sort(), ['subject', 'verify']);
  await win.evaluate(async () => { await window.api.secret.set('ai_cloud_key', ''); await window.api.settings.set({ ai_cloud: { consent_chat: false, enabled: false } }); });
  log('AI Assistant in main nav; "Prepare with AI" from Grades to verify prefills; setup card when no AI; offline answer saved; cloud preview shows only ticked records; provider error shown; conversations saved');

  // --- study timer ---
  await go(win, 'Study');
  await win.getByRole('button', { name: 'Start', exact: true }).click();
  await win.waitForTimeout(1200);
  let tstate = await win.evaluate(() => window.api.timer.get());
  assert.equal(tstate.status, 'running');
  await win.evaluate(async () => { const t = await window.api.timer.get(); await window.api.db.update('timers', 'active', { started_at: new Date(Date.parse(t.started_at) - 25 * 60000).toISOString(), segment_started_at: new Date(Date.parse(t.segment_started_at) - 25 * 60000).toISOString() }); });
  await win.getByRole('button', { name: 'Stop & save' }).click();
  await win.getByRole('button', { name: 'Save', exact: true }).click();
  await win.waitForTimeout(500);
  const logsN = await win.evaluate(async () => (await window.api.db.list('focus_logs')).filter((l) => l.session_type === 'stopwatch').length);
  assert.equal(logsN, 1);
  await shot(win, '07-study');
  log('stopwatch runs in the main process from timestamps; stop & save records one session');

  // --- report import ---
  const gradesBeforeReport = await win.evaluate(async () => JSON.stringify(await window.api.db.list('assessments')));
  await stubOpen(app, reportPng);
  await win.locator('aside').getByRole('button', { name: /^Reports/ }).click();
  await win.getByRole('button', { name: 'Upload report' }).click();
  await win.getByLabel('Report type').selectOption('semester1');
  await win.getByRole('button', { name: 'Choose report file…' }).click();
  await win.getByText(/Extracted grades \(/).waitFor({ timeout: 120000 });
  await shot(win, '08-report-review');
  await win.getByRole('button', { name: 'Confirm and save' }).click();
  await win.getByText('Official grades vs. your recorded evidence').waitFor({ timeout: 10000 });
  const rep = await win.evaluate(async () => (await window.api.db.list('reports'))[0]);
  const phy = rep.entries.find((e) => /Physics/.test(e.subject_name));
  assert.equal(phy?.myp_grade, 6);
  assert.ok(rep.entries.length >= 4);
  await shot(win, '09-report-analysis');
  const grades = await win.evaluate(async () => JSON.stringify(await window.api.db.list('assessments')));
  assert.equal(grades, gradesBeforeReport, 'report import did not change recorded grades');
  log(`report card imported (${rep.entries.length} subjects, Physics 6) and compared; recorded grades untouched`);

  // --- 2.2.0: exam timetable imported from the Timetable page (manual entry), replacing lessons and pausing Week A/B ---
  const yr = await win.evaluate(async () => { const s = await window.api.settings.get(); return (await window.api.db.list('academic_years')).find((y) => y.id === s.active_year_id); });
  assert.ok(yr.start_date <= '2027-01-18' && yr.end_date >= '2027-01-27', `test season inside the active year (${yr.start_date}–${yr.end_date})`);
  await go(win, 'Timetable');
  const ttBefore = await win.evaluate(async () => JSON.stringify(await window.api.db.list('timetables')));
  await win.getByTestId('import-exam-timetable').click();
  await win.getByRole('button', { name: 'Enter manually instead' }).click();
  const srow = (i) => win.getByTestId('season-row').nth(i);
  await srow(0).getByLabel('Date').fill('2027-01-18');
  await srow(0).getByLabel('Start').fill('08:00');
  await srow(0).getByLabel('End').fill('09:30');
  await srow(0).getByLabel('Title').fill('Mathematics Paper 1');
  await srow(0).getByLabel('Subject').selectOption({ label: 'Mathematics' });
  await win.getByRole('button', { name: 'Add a row' }).click();
  await srow(1).getByLabel('Type').selectOption('lunch');
  await srow(1).getByLabel('Date').fill('2027-01-18');
  await srow(1).getByLabel('Start').fill('11:40');
  await srow(1).getByLabel('End').fill('12:20');
  await win.getByRole('button', { name: 'Add a row' }).click();
  await srow(2).getByLabel('Date').fill('2027-01-26');
  await srow(2).getByLabel('Start').fill('10:00');
  await srow(2).getByLabel('End').fill('11:30');
  await srow(2).getByLabel('Title').fill('Physics');
  await srow(2).getByLabel('Subject').selectOption({ label: 'Physics' });
  await win.getByLabel('Season name').fill('January exams');
  await win.getByLabel('Season start').fill('2027-01-18');
  await win.getByLabel('Season end').fill('2027-01-26');
  await shot(win, '16-exam-season-review');
  await win.getByTestId('save-season').click();
  await win.getByTestId('season-import').waitFor({ state: 'detached' });
  const season = await win.evaluate(async () => { const p = (await window.api.db.list('academic_periods')).find((x) => x.kind === 'exam_season' && x.name === 'January exams'); const ex = (await window.api.db.list('exams')).filter((e) => e.season_id === p?.id); return { p, ex }; });
  assert.ok(season.p, 'season saved');
  assert.deepEqual([season.p.start_date, season.p.end_date, season.p.display_mode, season.p.rotation, season.p.schedule_items.length], ['2027-01-18', '2027-01-26', 'replace', 'pause', 3]);
  assert.deepEqual(season.ex.map((e) => [e.date, e.title]).sort(), [['2027-01-18', 'Mathematics Paper 1'], ['2027-01-26', 'Physics']]);
  assert.equal(await win.evaluate(async () => JSON.stringify(await window.api.db.list('timetables'))), ttBefore, 'Week A/B timetables unchanged');
  const toWeek = async (mon) => { await win.getByRole('button', { name: 'Next week', exact: true }).waitFor({ state: 'visible', timeout: 5000 });
    const currentWeek = win.getByRole('button', { name: 'Current week', exact: true });
    if (await currentWeek.isVisible()) await currentWeek.click(); const n = Math.round((Date.parse(mon) - Date.parse(await win.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }))) / 6048e5); for (let i = 0; i < n; i++) await win.getByRole('button', { name: 'Next week' }).click(); };
  const shownLetter = async () => (await win.getByRole('tablist', { name: 'Viewing timetable' }).getByRole('tab', { selected: true }).innerText()).match(/Week (A|B)/)[1];
  await toWeek('2027-01-18');
  await win.getByTestId('exam-day').first().waitFor();
  assert.equal(await win.getByTestId('exam-day').count(), 5, 'the whole week of 18 January shows the exam schedule');
  await win.getByTestId('rotation-paused').waitFor();
  await win.getByText('exam season', { exact: true }).first().waitFor({ timeout: 5000 }); // page subtitle names the season instead of Week A/B
  assert.equal(await win.getByRole('tablist', { name: 'Viewing timetable' }).getByRole('tab', { selected: true }).count(), 0, 'a fully paused week is neither Week A nor Week B');
  assert.match(await win.getByTestId('exam-day').first().innerText(), /08:00[\s\S]*Mathematics Paper 1[\s\S]*Lunch/);
  await shot(win, '17-timetable-exam-week');
  await win.getByRole('button', { name: 'Next week' }).click();
  await win.getByTestId('exam-day').first().waitFor();
  assert.equal(await win.getByTestId('exam-day').count(), 2, 'Mon 25 and Tue 26 are exam days; lessons return on Wed 27');
  const letterWithSeason = await shownLetter();

  // --- 2.2.0: exam report entered on the Reports page, linked to the season's exam, contributing one record ---
  const nAssess = await win.evaluate(async () => (await window.api.db.list('assessments')).length);
  await win.locator('aside').getByRole('button', { name: /^Reports/ }).click();
  await win.getByTestId('import-exam-report').click();
  await win.getByLabel('Examination season').selectOption({ label: 'January exams (2027-01-18)' });
  await win.getByRole('button', { name: 'Enter manually' }).click();
  const er = win.getByTestId('exam-report-row').first();
  await er.getByLabel('Subject on report').fill('Mathematics');
  await er.getByLabel('Your subject').selectOption({ label: 'Mathematics' });
  await er.getByLabel('MYP', { exact: true }).fill('6');
  await er.getByLabel('Mathematics criterion A').fill('7');
  await er.getByLabel('Mathematics criterion B').fill('6');
  await er.getByLabel('Exam date').fill('2027-01-18');
  await er.getByLabel('Exam in your calendar').selectOption({ label: 'Mathematics Paper 1 · 2027-01-18' });
  await er.getByLabel('Mathematics contribution').selectOption('new');
  await shot(win, '18-exam-report-review');
  await win.getByTestId('save-exam-report').click();
  await win.getByTestId('exam-report-import').waitFor({ state: 'detached' });
  const xr = await win.evaluate(async (sid) => { const r = (await window.api.db.list('reports')).find((x) => x.report_type === 'exam'); const a = (await window.api.db.list('assessments')).filter((x) => x.report_id === r?.id); const ex = (await window.api.db.list('exams')).find((e) => e.season_id === sid && e.date === '2027-01-18'); return { r, a, ex, n: (await window.api.db.list('assessments')).length }; }, season.p.id);
  assert.ok(xr.r && xr.r.season_id === season.p.id, 'exam report linked to its season');
  assert.equal(xr.a.length, 1);
  assert.equal(xr.n, nAssess + 1, 'exactly one record added');
  assert.deepEqual([xr.a[0].exam_id, xr.a[0].date, xr.a[0].levels.A, xr.a[0].levels.B, xr.a[0].levels.C], [xr.ex.id, '2027-01-18', 7, 6, null]);
  await win.getByTestId('exam-report-detail').waitFor();
  await win.getByRole('button', { name: 'Back', exact: true }).click();
  const semName = await win.evaluate(async (pid) => (await window.api.db.list('academic_periods')).find((p) => p.id === pid)?.name, xr.r.period_id);
  assert.ok(semName, 'exam report assigned to a semester');
  await win.getByTestId('reports-grouped').locator(`[data-section="${semName}"] [data-report="${xr.r.id}"]`).waitFor();
  await shot(win, '19-reports-grouped');
  log('exam report entered manually: linked to the season and its Mathematics exam, one semester record (A7 B6, C left unassessed), listed in the grouped Reports');

  // --- cancelling the season restores lessons and the normal rotation ---
  await go(win, 'Timetable');
  await win.getByTestId('season-list').locator('[data-season="January exams"]').getByRole('button', { name: 'Cancel' }).click();
  await win.getByRole('button', { name: 'Cancel season' }).click();
  await win.getByTestId('season-list').locator('[data-season="January exams"]').getByText('Cancelled').waitFor();
  await toWeek('2027-01-25');
  await win.getByRole('tablist', { name: 'Viewing timetable' }).waitFor();
  assert.equal(await win.getByTestId('exam-day').count(), 0);
  const letterWithout = await shownLetter();
  assert.notEqual(letterWithSeason, letterWithout, 'the paused exam week shifted the Week A/B rotation; cancelling restores it');
  log(`exam timetable from the Timetable page: week of 18 Jan shows the exam schedule (with lunch) instead of lessons, lessons return on Wed 27 Jan as Week ${letterWithSeason} (rotation paused), A/B timetables unchanged; cancelling gives Week ${letterWithout} back`);

  // --- 2.2.0: Start Semester 2 from the Current Semester page, then undo ---
  const semBefore = await win.evaluate(async () => { const s = await window.api.settings.get(); const y = (await window.api.db.list('academic_years')).find((x) => x.id === s.active_year_id); return { act: y.active_semester_id, a: JSON.stringify((await window.api.db.list('assessments')).map((a) => [a.id, a.period_id, a.levels])), subs: (await window.api.db.list('subjects')).length, tts: JSON.stringify(await window.api.db.list('timetables')) }; });
  await go(win, 'Grades');
  await win.getByRole('tab', { name: 'Current Semester' }).click();
  assert.match(await win.getByTestId('semester-title').innerText(), /^Semester 1/);
  await win.getByTestId('start-semester').click();
  await win.getByTestId('semester-wizard-summary').waitFor();
  await win.getByRole('button', { name: 'Continue' }).click();
  await win.getByLabel('Semester start date').fill('2027-02-01');
  await win.getByRole('button', { name: 'Continue' }).click();
  await win.getByTestId('semester-wizard-review').waitFor();
  await shot(win, '20-semester-wizard-review');
  await win.getByTestId('confirm-start-semester').click();
  await win.getByTestId('semester-wizard-done').waitFor();
  await win.getByRole('button', { name: 'Done' }).click();
  await win.waitForFunction(() => /^Semester 2/.test(document.querySelector('[data-testid="semester-title"]')?.textContent ?? ''));
  const semAfter = await win.evaluate(async () => { const s = await window.api.settings.get(); const y = (await window.api.db.list('academic_years')).find((x) => x.id === s.active_year_id); const p = await window.api.db.list('academic_periods'); return { act: y.active_semester_id, s2: p.find((x) => x.id === y.active_semester_id), subs: (await window.api.db.list('subjects')).length, tts: JSON.stringify(await window.api.db.list('timetables')) }; });
  assert.notEqual(semAfter.act, semBefore.act);
  assert.equal(semAfter.s2.start_date, '2027-02-01');
  assert.equal(semAfter.subs, semBefore.subs, 'subjects not recreated');
  assert.equal(semAfter.tts, semBefore.tts, 'timetables untouched');
  await shot(win, '21-semester-2-started');
  await win.getByRole('button', { name: 'Undo semester start' }).click();
  await win.getByRole('button', { name: 'Undo', exact: true }).click();
  await win.waitForFunction(() => /^Semester 1/.test(document.querySelector('[data-testid="semester-title"]')?.textContent ?? ''));
  const semUndone = await win.evaluate(async () => { const s = await window.api.settings.get(); const y = (await window.api.db.list('academic_years')).find((x) => x.id === s.active_year_id); return { act: y.active_semester_id, a: JSON.stringify((await window.api.db.list('assessments')).map((a) => [a.id, a.period_id, a.levels])) }; });
  assert.equal(semUndone.act, semBefore.act);
  assert.equal(semUndone.a, semBefore.a, 'every record back where it was');
  log('Start Semester 2 wizard (summary → date → review → confirm): Semester 2 from 1 Feb 2027, subjects and timetables untouched; Undo restores Semester 1 and every record exactly');

  // --- 2.2.0: companions and achievements (Today widget → My Collection), driven through the UI ---
  const rep1 = await win.evaluate(async () => (await window.api.db.list('reports')).find((r) => r.report_type === 'semester1'));
  const g1 = rep1.entries.map((e) => e.myp_grade).filter((g) => g);
  const avg1 = Math.round((g1.reduce((a, b) => a + b, 0) / g1.length) * 100) / 100;
  const NOVA = [[6.75, 'Celestial Ascendant'], [6.5, 'Galactic Sovereign'], [6.25, 'Eternova'], [6, 'Andromedrix'], [5.5, 'Nebularis'], [5, 'Crystallion'], [4.5, 'Celestara'], [4, 'Aetheris'], [3.5, 'Astralyth'], [3, 'Solaryx'], [0, 'Starborn Egg']];
  await go(win, 'Today');
  await win.getByTestId('companions-widget').waitFor();
  // Nova grew from the Semester 1 report imported earlier: its evolution waited until Today (never mid-task).
  await win.getByTestId('evolution').waitFor({ timeout: 10000 });
  await win.getByTestId('evolution-skip').click();
  const novaEvo = await win.getByTestId('evolution-name').innerText();
  assert.match(novaEvo, /^Nova became /);
  await win.getByTestId('evolution-close').click();
  await win.getByTestId('evolution').waitFor({ state: 'detached' });
  const gBefore = await win.evaluate(async () => ({ ach: (await window.api.db.list('achievements')).filter((a) => !a.revoked_at).map((a) => a.key), stage: document.querySelector('[data-testid="atlas-stage"]').textContent, hours: Number(document.querySelector('[data-testid="atlas-mini"]').dataset.minutes) / 60 }));
  const addMin = Math.ceil((10 - gBefore.hours) * 60) + 10; // just past 10 h
  assert.ok(!gBefore.ach.includes('getting_serious') && gBefore.stage === 'Dragon Egg', `starting point: ${gBefore.stage}, ${gBefore.ach.join(',')}`);
  // A recent window with no other study in it, so the merge of overlapping records does not absorb any of it.
  const placed = await win.evaluate(async (min) => {
    const logs = await window.api.db.list('focus_logs');
    const sess = (await window.api.db.list('study_sessions')).filter((x) => x.status === 'completed');
    const busy = [...logs.map((l) => [Date.parse(l.ended_at) - l.focus_minutes * 60000, Date.parse(l.ended_at)]), ...sess.map((x) => [new Date(x.start).getTime(), new Date(x.start).getTime() + x.actual_minutes * 60000])];
    for (let back = 1; back < 10; back++) {
      const start = new Date(); start.setDate(start.getDate() - back); start.setHours(0, 20, 0, 0);
      const end = new Date(start.getTime() + min * 60000);
      if (busy.some(([a, b]) => a < end.getTime() && b > start.getTime())) continue;
      await window.api.db.create('focus_logs', { started_at: start.toISOString(), ended_at: end.toISOString(), focus_minutes: min, session_type: 'stopwatch', topic: 'Revision' });
      return start.toISOString();
    }
    return null;
  }, addMin);
  assert.ok(placed, 'found a free window for the test log');
  await win.waitForFunction(() => document.querySelector('[data-testid="atlas-stage"]')?.textContent === 'Emberling', null, { timeout: 10000 });
  // 2.2.1: the cinematic sequence plays once (appear → charge → transform → burst → reveal), can be skipped, and is remembered.
  // The achievement card for the same milestone waits until the evolution has finished.
  await win.getByTestId('evolution').waitFor({ timeout: 10000 });
  assert.equal(await win.getByTestId('evolution').getAttribute('data-phase'), 'appear');
  assert.equal(await win.getByTestId('evolution').getAttribute('data-tier'), 'major');
  assert.equal(await win.getByTestId('celebration').count(), 0, 'achievement card waits for the evolution');
  await win.waitForFunction(() => document.querySelector('[data-testid="evolution"]')?.dataset.phase === 'charge', null, { timeout: 5000 });
  await shot(win, '22a-evolution-charge');
  await win.getByTestId('evolution-skip').click();
  assert.match(await win.getByTestId('evolution-name').innerText(), /became Emberling!/);
  assert.match(await win.getByTestId('evolution').innerText(), /Common[\s\S]*Bronze rank[\s\S]*Form 2 of 26[\s\S]*10 study hours[\s\S]*Achievement: Getting Serious/i);
  assert.equal(await win.getByTestId('celebration').count(), 0, 'still waiting during the reveal');
  await shot(win, '22b-evolution-reveal');
  await win.getByTestId('evolution-close').click();
  await win.getByTestId('evolution').waitFor({ state: 'detached' });
  await win.waitForFunction(async () => (await window.api.settings.get()).gamification.atlas_best === 2);
  // Earlier unlocks may be showing first; dismiss them (the card never blocks the page) until the new one appears.
  let celeb = '';
  for (let i = 0; i < 5 && !/Getting Serious/.test(celeb); i++) {
    if (celeb) { await win.getByTestId('celebration').getByRole('button', { name: 'Dismiss' }).click({ timeout: 3000 }).catch(() => {}); await win.waitForTimeout(300); }
    await win.getByTestId('celebration').waitFor({ timeout: 10000 });
    celeb = await win.getByTestId('celebration').innerText();
  }
  assert.match(celeb, /Getting Serious/);
  await win.waitForTimeout(600);
  assert.equal(await win.getByTestId('evolution').count(), 0, 'not shown again: ' + (await win.getByTestId('evolution').getAttribute('aria-label').catch(() => '')) + JSON.stringify((await win.evaluate(() => window.api.settings.get())).gamification));
  await win.getByTestId('pet-atlas').click();
  await win.getByTestId('companion-says').waitFor();
  assert.equal(rep1.verified, true, 'the imported Semester 1 report is official');
  assert.equal(await win.getByTestId('nova-stage').innerText(), NOVA.find(([t]) => avg1 >= t)[1], `Nova from the official average ${avg1}`);
  await shot(win, '22-today-companions');
  // Low CPU: the idle animation rests after 15 s without interaction (frozen in place) and wakes on hover.
  await win.mouse.move(2, 2);
  const nova = win.getByTestId('nova-mini').locator('[data-awake]');
  await nova.and(win.locator('[data-awake="false"]')).waitFor({ timeout: 25000 });
  const playState = () => nova.locator('svg.companion-art').first().evaluate((el) => { const a = [el, ...el.querySelectorAll('*')].find((x) => getComputedStyle(x).animationName !== 'none'); return a ? getComputedStyle(a).animationPlayState.split(',')[0] : 'no animation'; });
  assert.equal(await playState(), 'paused', 'resting companion art is paused');
  await nova.hover();
  assert.equal(await nova.getAttribute('data-awake'), 'true', 'hover wakes the companion');
  assert.equal(await playState(), 'running', 'awake companion art animates');
  // Expanded inspection view.
  await win.getByTestId('inspect-atlas').click();
  await win.getByTestId('inspect').waitFor();
  assert.match(await win.getByTestId('inspect').innerText(), /Emberling[\s\S]*Bronze rank · form 2 of 26[\s\S]*Coming up[\s\S]*Pyrix/i);
  await shot(win, '22c-inspect');
  // 2.2.2: the X must be clickable even under the macOS title-bar drag strip (Electron lets drag regions swallow
  // clicks whatever the z-index), so every overlay carves itself out with no-drag, and the X is the top element.
  const xProbe = await win.getByTestId('inspect-close').evaluate((b) => {
    const r = b.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { region: getComputedStyle(b).getPropertyValue('-webkit-app-region') || getComputedStyle(b).webkitAppRegion, overlay: getComputedStyle(b.closest('[data-testid="inspect"]')).webkitAppRegion, top: hit === b || b.contains(hit), w: r.width, h: r.height, pos: getComputedStyle(b).position };
  });
  assert.deepEqual(xProbe, { region: 'no-drag', overlay: 'no-drag', top: true, w: 44, h: 44, pos: 'fixed' }, 'inspect X is a 44 px, fixed, no-drag, topmost control');
  // It stays reachable after scrolling the content.
  await win.getByTestId('inspect').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await win.getByTestId('inspect-close').click();
  await win.getByTestId('inspect').waitFor({ state: 'detached' });
  // The visible Close button at the end of the content also closes it, and so does Escape.
  await win.getByTestId('inspect-atlas').click();
  await win.getByTestId('inspect-done').click();
  await win.getByTestId('inspect').waitFor({ state: 'detached' });
  await win.getByTestId('inspect-atlas').click();
  await win.getByTestId('inspect').waitFor();
  await win.keyboard.press('Escape');
  await win.getByTestId('inspect').waitFor({ state: 'detached' });
  const stored = await win.evaluate(async () => (await window.api.db.list('achievements')).map((a) => a.id));
  assert.ok(stored.includes('ach-getting_serious') && stored.includes('ach-first_steps'), 'unlocks stored with stable ids');
  await win.getByTestId('open-collection').click();
  await win.getByTestId('gallery').waitFor();
  assert.equal(await win.locator('[data-testid="achievement"]').count(), 36);
  await win.getByRole('tab', { name: 'Study time' }).click();
  assert.equal(await win.locator('[data-testid="achievement"]').count(), 9);
  assert.equal(await win.locator('[data-key="first_steps"]').getAttribute('data-unlocked'), 'true');
  assert.match(await win.locator('[data-key="first_steps"]').innerText(), /Unlocked \d{4}-\d{2}-\d{2}/);
  assert.equal(await win.locator('[data-key="getting_serious"]').getAttribute('data-unlocked'), 'true');
  assert.equal(await win.locator('[data-key="focused_student"]').getAttribute('data-unlocked'), 'false');
  assert.match(await win.locator('[data-key="focused_student"]').innerText(), /\d+\.\d+ \/ 25 h/);
  await win.getByRole('tab', { name: 'Locked', exact: true }).click();
  assert.equal(await win.locator('[data-key="first_steps"]').count(), 0);
  await shot(win, '23-achievements-gallery');
  await win.getByTestId('collection').getByRole('tab', { name: 'Companions' }).click();
  await win.getByTestId('atlas-panel').waitFor();
  assert.match(await win.getByTestId('atlas-total').innerText(), /^1\d\.\d h$/);
  // Every form is listed (locked ones as silhouettes with their requirement); any reached form can be equipped.
  assert.equal(await win.getByTestId('atlas-forms').locator('[data-testid="form-card"]').count(), 26);
  assert.equal(await win.getByTestId('atlas-forms').locator('[data-unlocked="true"]').count(), 2);
  assert.match(await win.getByTestId('atlas-forms').innerText(), /Origin of Eternity[\s\S]*Absolute[\s\S]*1,000 study hours[\s\S]*Locked/);
  await win.getByTestId('atlas-forms').locator('[data-testid="form-card"]').first().getByRole('radio').click();
  await win.waitForFunction(async () => (await window.api.settings.get()).gamification.atlas_form === 1);
  await win.getByTestId('atlas-forms').locator('[data-testid="form-card"]').nth(1).getByRole('radio').click();
  await win.waitForFunction(async () => (await window.api.settings.get()).gamification.atlas_form === null);
  // Replay any reached evolution from the collection; accessories list shows what unlocks them.
  await win.getByTestId('replay-atlas').click();
  await win.getByTestId('evolution').waitFor();
  assert.equal(await win.getByTestId('evolution').evaluate((el) => getComputedStyle(el).webkitAppRegion), 'no-drag', 'evolution overlay is outside the drag region');
  await win.getByTestId('evolution-x').click();  // visible X closes mid-animation
  await win.getByTestId('evolution').waitFor({ state: 'detached' });
  await win.getByTestId('replay-atlas').click();
  await win.getByTestId('evolution').waitFor();
  await win.getByTestId('evolution-skip').click();
  await win.getByTestId('evolution-close').click();
  await win.getByTestId('evolution').waitFor({ state: 'detached' });
  assert.match(await win.getByTestId('atlas-accessories').innerText(), /Scholar scarf · 50 study hours/);
  await win.getByLabel('Atlas name').fill('Ember');
  await win.getByLabel('Atlas name').press('Enter');
  await win.waitForFunction(async () => (await window.api.settings.get()).gamification.atlas_name === 'Ember');
  await shot(win, '24-companions');
  await win.keyboard.press('Escape');
  await win.getByTestId('collection').waitFor({ state: 'detached' });
  await win.getByTestId('atlas-mini').getByText('Ember', { exact: true }).waitFor();
  // Turning it off hides everything and keeps progress.
  const nAch = stored.length;
  await win.evaluate(() => window.api.settings.set({ gamification: { enabled: false } }));
  await win.getByTestId('companions-widget').waitFor({ state: 'detached' });
  assert.equal(await win.evaluate(async () => (await window.api.db.list('achievements')).length) >= nAch, true);
  await win.evaluate(() => window.api.settings.set({ gamification: { enabled: true } }));
  await win.getByTestId('companions-widget').waitFor();
  log(`companions: ${(addMin / 60).toFixed(1)} h logged → Atlas ${gBefore.stage} → Emberling and Getting Serious unlocked; Nova ${await win.getByTestId('nova-stage').innerText()} from the official Semester 1 report; idle animation rests after 15 s (paused) and wakes on hover; grouped celebration; collection shows 36 achievements with category/status filters, progress and unlock dates; evolution sequences held until Today, skippable, once (${novaEvo}, Atlas → Emberling; the achievement card waited for it) + replay; inspection view; 26 forms listed, equip earlier form; petting; rename saved; turning off hides everything and keeps ${nAch} unlocks`);

  // --- full backup ---
  const arch = await win.evaluate(() => window.api.archive.create({}));
  assert.ok(fs.existsSync(arch.file));
  const prev = await win.evaluate((f) => window.api.archive.inspect(f), arch.file);
  assert.equal(prev.preview.ok, true);
  assert.equal(prev.preview.attachments >= 2, true);
  log(`full backup archive written and verified (${path.basename(arch.file)}, ${prev.preview.attachments} attachments)`);

  // --- finish MYP year, start IBDP ---
  const yearId = await win.evaluate(async () => (await window.api.settings.get()).active_year_id);
  await go(win, 'Academic History');
  await win.getByRole('button', { name: 'Finish year' }).click();
  await win.getByRole('button', { name: 'Back up and archive year' }).click();
  await win.getByText(/is archived\./).waitFor({ timeout: 20000 });
  await win.getByRole('button', { name: 'Start the next academic year' }).click();
  await win.getByRole('button', { name: /IB Diploma Programme/ }).waitFor().catch(() => {});
  for (let i = 0; i < 4; i++) {
    if (i === 1) await win.getByRole('button', { name: /IB Diploma Programme/ }).click();
    await win.getByRole('button', { name: /^Continue/ }).click();
  }
  await win.getByRole('button', { name: '+ Chemistry' }).click();
  await win.getByRole('button', { name: '+ Physics' }).click();
  await win.getByRole('button', { name: /^Continue/ }).click();
  await win.getByRole('button', { name: 'Create and activate' }).click();
  await win.getByRole('heading', { name: 'Set up your timetable' }).waitFor({ timeout: 10000 });
  const after = await win.evaluate(async (old) => {
    const s = await window.api.settings.get();
    const subs = await window.api.db.list('subjects');
    const years = await window.api.db.list('academic_years');
    return { active: s.active_year_id, newSubs: subs.filter((x) => x.academic_year_id === s.active_year_id).map((x) => x.name), oldSubs: subs.filter((x) => x.academic_year_id === old).length, old: years.find((y) => y.id === old).status, newProg: years.find((y) => y.id === s.active_year_id).programme, core: s.nav.show_ib_core };
  }, yearId);
  assert.notEqual(after.active, yearId);
  assert.deepEqual(after.newSubs.sort(), ['Chemistry', 'Physics']);
  assert.equal(after.oldSubs, 11);
  assert.equal(after.old, 'archived');
  assert.equal(after.newProg, 'ibdp');
  assert.equal(after.core, true);
  await win.getByRole('button', { name: 'Cancel' }).click();
  await go(win, 'Today');
  await shot(win, '10-today-new-year');
  log('MYP year finished (verified backup, archived read-only); fresh IBDP Year 1 workspace with continuing subjects');

  // --- past year read-only view ---
  await win.locator('aside').getByRole('button', { name: /Grade 11/ }).first().click();
  await win.getByRole('option', { name: /2026–2027/ }).click();
  await win.getByText(/archived and read-only/).waitFor();
  await go(win, 'Tasks');
  await win.getByText('WW1 causes essay').first().waitFor();
  await shot(win, '11-past-year');
  const ro = await win.evaluate(async () => { try { await window.api.db.update('assignments', 'asg-essay', { title: 'x' }); return 'changed'; } catch (e) { return e.message; } });
  assert.match(ro, /read-only/);
  await win.getByRole('button', { name: /Return to current year/ }).click();
  log('past year opens read-only with its own tasks; edits are refused; return to current year works');

  // --- 2.1.0: previous academic year does not change the active year ---
  const activeBefore = await win.evaluate(async () => (await window.api.settings.get()).active_year_id);
  await go(win, 'Academic History');
  await win.getByRole('button', { name: 'Add previous academic year' }).click();
  const py = win.getByRole('dialog', { name: 'Add previous academic year' });
  await py.getByLabel('Name').fill('2023–2024');
  await py.getByLabel('First day').fill('2023-08-01');
  await py.getByLabel('Last day').fill('2024-06-30');
  await py.getByRole('button', { name: 'Add year' }).click();
  await py.waitFor({ state: 'detached' });
  const pastYear = await win.evaluate(async () => ({ s: await window.api.settings.get(), y: (await window.api.db.list('academic_years')).find((y) => y.name === '2023–2024') }));
  assert.equal(pastYear.s.active_year_id, activeBefore, 'active year unchanged');
  assert.equal(pastYear.y.status, 'archived');
  assert.equal(pastYear.y.unlocked, true);
  log('previous academic year added as an unlocked past year; the active year is unchanged');

  // --- 2.1.0: catch-up assessment at lunch, linked to the original ---
  const cuSetup = await win.evaluate(async () => {
    const subj = (await window.api.db.list('subjects')).find((x) => x.name === 'Physics');
    // "Today" in the profile's time zone, as the app computes it (the renderer's clock may already be on the next day).
    const tz = (await window.api.settings.get()).timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const o = await window.api.db.create('assignments', { title: 'Optics test', item_type: 'assessment', classification: 'summative', format: 'test', subject_id: subj.id, due_date: '2026-11-20', criteria: ['A', 'B'] });
    return { o, d };
  });
  await win.locator('aside').getByRole('button', { name: /Quick Add/ }).click();
  await win.getByRole('tab', { name: 'Catch-up assessment' }).click();
  await win.getByLabel('Original assessment').selectOption({ label: 'Optics test — 2026-11-20' });
  await win.getByLabel('Status of the original').selectOption('awaiting');
  await win.getByLabel('Time (optional)').fill('11:40');
  await win.getByLabel('End time').fill('12:10');
  await shot(win, '13-catch-up-quick-add');
  await win.getByRole('button', { name: 'Add catch-up' }).click();
  await win.getByRole('dialog', { name: 'Quick add' }).waitFor({ state: 'detached' });
  const cu = await win.evaluate(async (oid) => { const all = await window.api.db.list('assignments'); return { c: all.find((a) => a.original_id === oid), o: all.find((a) => a.id === oid) }; }, cuSetup.o.id);
  assert.ok(cu.c && cu.c.catch_up && cu.c.item_type === 'assessment' && cu.c.classification === 'summative', 'catch-up saved as its own assessment');
  assert.equal(cu.c.title, 'Optics test');
  assert.deepEqual([cu.c.start_time, cu.c.end_time, cu.c.duration_minutes], ['11:40', '12:10', 30]);
  assert.deepEqual(cu.c.criteria, ['A', 'B']);
  assert.equal(cu.o.catch_up_status, 'awaiting');
  await go(win, 'Tasks');
  await win.getByRole('tab', { name: 'Calendar' }).click();
  // Timed: shown in the 11:40 slot of today's column (not as an all-day deadline).
  const cuBlock = win.getByTestId(`cal-day-${cuSetup.d}`).locator('[data-kind="catchup"]');
  await cuBlock.waitFor({ timeout: 5000 });
  assert.equal(await cuBlock.getAttribute('title'), 'Catch-up: Optics test (11:40–12:10)');
  log('Quick Add catch-up at lunch (11:40–12:10): linked to the original, classification kept, shown in Calendar');

  // --- 2.1.0: personal time block from the Calendar ---
  await win.getByRole('button', { name: 'Time block', exact: true }).click();
  const tb = win.getByRole('dialog', { name: 'New time block' });
  await tb.getByLabel('Title').fill('Football practice');
  await tb.getByRole('button', { name: 'Save' }).click();
  await tb.waitFor({ state: 'detached' });
  const blocks = await win.evaluate(() => window.api.db.list('time_blocks'));
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].title, 'Football practice');
  await win.getByText('Football practice').first().waitFor();
  await shot(win, '14-calendar-time-block');
  log('time block created from the Calendar and shown on it');

  // --- 2.2.0: Current Semester — criterion cards / compact table (remembered) and the analytical view selector ---
  await go(win, 'Grades');
  await win.getByRole('tab', { name: 'Current Semester' }).click();
  await win.getByRole('tab', { name: 'Criterion cards' }).click();
  await win.getByTestId('semester-cards').waitFor();
  assert.equal(await win.evaluate(async () => (await window.api.settings.get()).grading.semester_layout), 'cards');
  const cardText = await win.locator('[data-testid="semester-cards"] > [data-subject]').first().innerText();
  await win.getByRole('tab', { name: 'Highest' }).click();
  await win.getByTestId('hypothetical-note').waitFor();
  const bestText = await win.locator('[data-testid="semester-cards"] > [data-subject]').first().innerText();
  assert.match(bestText, /Hypothetical/);
  await shot(win, '15-grades-semester-cards');
  await win.getByRole('tab', { name: 'Average' }).click();
  await win.getByTestId('hypothetical-note').waitFor({ state: 'detached' });
  assert.equal(await win.locator('[data-testid="semester-cards"] > [data-subject]').first().innerText(), cardText);
  await win.getByRole('tab', { name: 'Compact table' }).click();
  await win.getByTestId('semester-table').waitFor();
  assert.equal(await win.evaluate(async () => (await window.api.settings.get()).grading.semester_layout), 'table');
  log('Current Semester: cards ↔ compact table remembered; Highest is labelled hypothetical and Average restores the estimate');

  // --- dark mode + mobile layout screenshots ---
  await win.evaluate(() => window.api.settings.set({ appearance: { theme: 'dark' } }));
  await go(win, 'Grades');
  await win.waitForTimeout(400);
  await shot(win, '12-grades-dark');
  { const now = await win.getByTestId('metric-now').innerText(); assert.doesNotMatch(now, /(\d{4}–\d{4}) · \1/, 'the year is not repeated in the Now card'); }
  await win.evaluate(() => window.api.settings.set({ appearance: { theme: 'light' } }));

  // --- restart: persistence ---
  const before = await win.evaluate(() => window.api.db.counts());
  await app.close();
  ({ app, win } = await launch());
  await win.locator('[data-page="today"]').waitFor({ timeout: 15000 });
  const after2 = await win.evaluate(() => window.api.db.counts());
  delete before.notifications; delete after2.notifications;
  assert.deepEqual(after2, before);
  log('everything persists across restart (no re-migration, same counts)');

  // --- security ---
  const sec = await win.evaluate(async () => {
    const out = [typeof window.require, typeof window.process];
    for (const f of [() => window.api.db.list('sqlite_master'), () => window.api.app.openExternal('file:///etc/passwd'), () => window.api.cloud.cmd('signIn', { email: 'x', password: 'y' })])
      try { await f(); out.push('accepted'); } catch { out.push('rejected'); }
    return out;
  });
  assert.deepEqual(sec, ['undefined', 'undefined', 'rejected', 'rejected', 'rejected']);
  log('renderer has no Node access; IPC rejects bad tables, non-web URLs, and cloud calls without a configured project');
  // 2.2.2: PDF export renders in an isolated session that loads nothing from the network (no IP leak via note images).
  {
    const http = await import('node:http');
    let hits = 0;
    const srv = http.createServer((_q, r) => { hits++; r.end('x'); }).listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    const port = srv.address().port;
    const out = path.join(os.tmpdir(), `myp-e2e-${Date.now()}.pdf`);
    await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, out);
    const saved = await win.evaluate((u) => window.api.app.exportPdf(`<h1>Notes</h1><img src="${u}/pixel.png"><link rel="stylesheet" href="${u}/s.css">`, 'Notes'), `http://127.0.0.1:${port}`);
    srv.close();
    assert.equal(saved, out);
    assert.equal(fs.readFileSync(out).subarray(0, 5).toString(), '%PDF-', 'a PDF was written');
    fs.rmSync(out, { force: true });
    assert.equal(hits, 0, 'the PDF window made no network request');
  }
  log('PDF export renders offline in an isolated session (remote images in notes are not fetched)');
  // Updater: this build carries the release public key and repository, so a check really tries GitHub; in test mode
  // the main process may not reach the internet, so the check fails closed. Download/open refuse without a verified
  // check. (Signature, hash, architecture and tamper handling are covered by tests/updater*.test.ts.)
  const upd = await win.evaluate(async () => {
    const out = [];
    try { out.push((await window.api.app.checkUpdate()).status); } catch (e) { out.push(/network to api\.github\.com is blocked/.test(e.message) ? 'blocked' : e.message); }
    for (const f of [() => window.api.app.downloadUpdate(), () => window.api.app.openUpdate()]) try { await f(); out.push('accepted'); } catch { out.push('rejected'); }
    return out;
  });
  assert.deepEqual(upd, ['blocked', 'rejected', 'rejected']);
  log('updater: configured (signed releases) but no network in tests — the check fails closed; download and install refuse without a verified, signed check');

  await app.close();
  currentApp = null;

  // --- packaged-style self-test mode against a copy of the data ---
  const copyDir = path.join(root, 'copy for self test');
  fs.cpSync(dataDir, copyDir, { recursive: true });
  const out = path.join(root, 'selftest.json');
  const st = await electron.launch({ args: [...args, '--self-test', `--self-test-out=${out}`], env: { ...env, MYP_DATA_DIR: copyDir, MYP_TEST: '' }, ...(packaged ? { executablePath: packaged } : {}) });
  await new Promise((r) => st.process().on('exit', r));
  const report = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(report.ok, true, JSON.stringify(report).slice(0, 400));
  log(`--self-test mode reports ok (schema ${report.schemaVersion}, renderer loaded Today, ${report.counts.assignments} tasks)`);

  const real = errors.filter((e) => !/Failed to load resource|ERR_FILE_NOT_FOUND|net::ERR/.test(e));
  if (real.length) {
    console.log('\nRenderer errors:\n' + real.join('\n'));
    process.exitCode = 1;
  } else log('no renderer errors logged');
  console.log(`\nE2E passed (${step} checks). Screenshots in ${shots}`);
} catch (e) {
  console.error('\nE2E FAILED at step', step + 1, '\n', e);
  console.log('Renderer errors so far:\n' + errors.join('\n'));
  try { await shot(null, 'zz-failure'); } catch {}
  process.exitCode = 1;
} finally {
  await currentApp?.close().catch(() => {});
  if (!process.env.KEEP_E2E) fs.rmSync(root, { recursive: true, force: true });
}
