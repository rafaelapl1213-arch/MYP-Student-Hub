#!/usr/bin/env node
// Read-only checks on MYP Student Hub database files. Used by scripts/build-mac.sh; never writes to a database.
//   node scripts/verify-data.mjs inspect <file.sqlite>            → integrity, schema version, row counts (JSON)
//   node scripts/verify-data.mjs compare <original.sqlite> <self-test.json>
//        → checks the packaged app's self-test (run on a COPY) opened the data, kept every row, and is healthy.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const initSqlJs = require('sql.js');

async function inspect(file) {
  const SQL = await initSqlJs({ locateFile: (f) => require.resolve('sql.js/dist/' + f) });
  const db = new SQL.Database(new Uint8Array(fs.readFileSync(file)));
  try {
    const integrity = db.exec('PRAGMA integrity_check')[0]?.values?.[0]?.[0];
    const fk = db.exec('PRAGMA foreign_key_check')[0]?.values?.length ?? 0;
    let schema = 0;
    try { schema = Number(db.exec("SELECT value FROM meta WHERE key='schema_version'")[0]?.values?.[0]?.[0] ?? 0); } catch { /* no meta table */ }
    const tables = (db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")[0]?.values ?? []).map((r) => r[0]);
    const counts = {};
    for (const t of tables) counts[t] = Number(db.exec(`SELECT count(*) FROM "${t.replace(/"/g, '""')}"`)[0].values[0][0]);
    return { file, ok: integrity === 'ok' && fk === 0, integrity, foreignKeyProblems: fk, schemaVersion: schema, counts };
  } finally {
    db.close();
  }
}

// Tables whose rows are bookkeeping, not student data (may legitimately change during an upgrade).
const BOOKKEEPING = new Set(['meta', 'notification_log', 'sync_outbox', 'sync_revs', 'sync_meta']);

const [cmd, a, b] = process.argv.slice(2);
try {
  if (cmd === 'inspect' && a) {
    const r = await inspect(a);
    console.log(JSON.stringify(r, null, 1));
    process.exit(r.ok ? 0 : 1);
  } else if (cmd === 'compare' && a && b) {
    const before = await inspect(a);
    const st = JSON.parse(fs.readFileSync(b, 'utf8'));
    const problems = [];
    if (!before.ok) problems.push(`original database failed its integrity check (${before.integrity})`);
    if (!st.ok) problems.push(`self-test did not pass: ${st.stage ?? ''} ${st.error ?? JSON.stringify(st.renderer ?? {})}`);
    if (st.ok && st.schemaVersion < before.schemaVersion) problems.push(`schema went backwards (${before.schemaVersion} → ${st.schemaVersion})`);
    const after = st.counts ?? {};
    for (const [t, n] of Object.entries(before.counts)) {
      if (BOOKKEEPING.has(t)) continue;
      if (!(t in after)) problems.push(`table "${t}" (${n} rows) is not reported by the new version`);
      else if (after[t] < n) problems.push(`table "${t}": ${n} rows before, ${after[t]} after`);
    }
    if (before.schemaVersion > 0 && before.schemaVersion < (st.schemaVersion ?? 0) && !st.preMigrationBackup) problems.push('no verified pre-migration backup was reported');
    const kept = Object.entries(before.counts).filter(([t]) => !BOOKKEEPING.has(t)).reduce((s, [, n]) => s + n, 0);
    console.log(JSON.stringify({ ok: problems.length === 0, problems, schemaBefore: before.schemaVersion, schemaAfter: st.schemaVersion, rowsChecked: kept, appVersion: st.version, arch: st.arch }, null, 1));
    process.exit(problems.length ? 1 : 0);
  } else {
    console.error('usage: verify-data.mjs inspect <db> | compare <original-db> <self-test.json>');
    process.exit(2);
  }
} catch (e) {
  console.error(JSON.stringify({ ok: false, error: String(e?.message ?? e) }));
  process.exit(1);
}
