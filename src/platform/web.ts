/**
 * Browser/iPhone implementation of the same `window.api` the Mac app exposes. Data lives in SQLite (sql.js) stored in
 * IndexedDB on the device and syncs through the same engine and cloud schema as the Mac app.
 */
import { communityCommand } from '../../shared/community';
import initSqlJs from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { createClient } from '@supabase/supabase-js';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { AppDatabase } from '../../shared/db-core';
import { TABLE_NAMES } from '../../shared/schema';
import { finishYear, startYear, yearSummary, activateYear, unlockYear } from '../../shared/years';
import { startNextSemester, undoSemesterStart } from '../../shared/semesters';
import { saveExamSeason, cancelExamSeason } from '../../shared/examseason';
import { saveExamReport, setReportInvalid } from '../../shared/examreport';
import { runAchievementSync, ACHIEVEMENT_INPUTS } from '../../shared/achievements';
import { createCloud, type Cloud } from '../../shared/cloud';
import { effectiveCloud, builtinCloud } from '../../shared/build-config';
import { cloudChat, cloudChatReady } from '../../shared/ai';
import { SyncEngine, cloudFilePath, SYNCED_SETTINGS } from '../../shared/sync';
import { TimerService } from '../../electron/timer-service';
import { buildReminders, evaluateReminders } from '../../shared/reminders';
import { exportIcs, parseIcs } from '../../shared/ics';
import { toCsv } from '../../shared/backup';
import { uid, systemTimeZone } from '../../shared/dates';

/* ---------------- tiny IndexedDB key/value ---------------- */
const IDB = 'myp-student-hub';
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(IDB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('kv');
      r.result.createObjectStore('files');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet<T>(store: 'kv' | 'files', key: string): Promise<T | undefined> {
  const d = await idb();
  return new Promise((res, rej) => {
    const q = d.transaction(store).objectStore(store).get(key);
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}
async function idbPut(store: 'kv' | 'files', key: string, value: unknown) {
  const d = await idb();
  return new Promise<void>((res, rej) => {
    const tx = d.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}
async function idbDel(store: 'kv' | 'files', key: string) {
  const d = await idb();
  return new Promise<void>((res) => {
    const tx = d.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => res();
  });
}
async function idbKeys(store: 'kv' | 'files'): Promise<string[]> {
  const d = await idb();
  return new Promise((res) => {
    const q = d.transaction(store).objectStore(store).getAllKeys();
    q.onsuccess = () => res(q.result as string[]);
  });
}

const listeners = new Map<string, Set<(p: any) => void>>();
const emit = (ch: string, p?: unknown) => listeners.get(ch)?.forEach((f) => f(p));
const toB64 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const download = (data: BlobPart | Uint8Array, name: string, type: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};
const pickFile = (accept: string, multiple = false): Promise<File[]> =>
  new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept;
    i.multiple = multiple;
    i.onchange = () => res([...(i.files ?? [])]);
    i.click();
  });
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
const sha256 = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b.slice()))].map((x) => x.toString(16).padStart(2, '0')).join('');

export async function installWebApi() {
  const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl });
  const saved = await idbGet<Uint8Array>('kv', 'db');
  let migratedFrom: number | null = null;
  let preMigrationBackup: string | null = null;
  const db = await AppDatabase.fromBytes(SQL, saved ?? null, { save: (bytes) => idbPut('kv', 'db', bytes) }, {
    beforeMigrate: async (bytes, from, to) => {
      const key = `pre-migration-schema${from}-to-${to}-${stamp()}`;
      await idbPut('kv', key, bytes);
      preMigrationBackup = key;
    },
  });
  migratedFrom = db.migratedFrom;
  navigator.storage?.persist?.().catch(() => {});
  let achTimer: any = null;
  const syncAch = () => { try { runAchievementSync(db as any); } catch (e) { console.error('achievement sync', e); } };
  db.onChange = (tables) => {
    emit('db:changed', tables);
    if (tables.some((t) => ACHIEVEMENT_INPUTS.includes(t))) { clearTimeout(achTimer); achTimer = setTimeout(syncAch, 400); }
    if (tables.includes('timers')) emit('timer:state', db.get('timers', 'active'));
  };
  syncAch();
  let deviceId = db.getMeta('device_id');
  if (!deviceId) {
    deviceId = 'web-' + uid();
    db.setMeta('device_id', deviceId);
  }
  const timers = new TimerService(db as any, deviceId);
  timers.onFinish = (t, what) => {
    emit('timer:finished', { what, timer: t });
    void showLocal(what === 'focus' ? 'Focus block complete' : 'Study timer finished', t.topic || 'Your study time has been saved.');
  };
  timers.loop();
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && (timers.tick(), runReminders()));

  /* ---------------- cloud ---------------- */
  let cloud: Cloud | null = null;
  let engine: SyncEngine | null = null;
  let cfgKey = '';
  const ensure = async () => {
    const s = effectiveCloud(db.getSettings().sync);
    if (s.mode === 'none') throw new Error('This copy of Student Hub has no cloud configured. Everything still works on this device.');
    const key = s.url + '|' + s.anonKey;
    if (cloud && key === cfgKey) return cloud;
    engine?.stop();
    cloud = await createCloud(createClient, { url: s.url, anonKey: s.anonKey }, localStorage, { redirectTo: location.origin + location.pathname, isBrowser: true });
    engine = new SyncEngine(db, cloud.transport(), deviceId!);
    engine.onState = (st) => emit('cloud:state', st);
    cfgKey = key;
    return cloud;
  };
  const startSync = async () => {
    const s = db.getSettings();
    if (!s.sync.enabled || effectiveCloud(s.sync).mode === 'none') return;
    try {
      const c = await ensure();
      if ((await c.user()) && engine!.linkedUserId()) {
        await engine!.start(60000);
        // Include an existing push subscription (notifications may have been allowed before signing in).
        const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription().catch(() => null);
        const j = sub ? (sub.toJSON() as any) : null;
        await c.registerDevice(deviceId!, /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : 'Browser', 'web', j?.keys ? { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth } : null).catch(() => {});
      }
    } catch (e) {
      console.error('[sync]', e);
    }
  };
  // The built-in production cloud comes from the build (cloud.config.json) and is NOT copied into settings,
  // so a later rebuild with a different project is picked up and a custom project stays an explicit choice.
  addEventListener('online', () => void engine?.syncNow());

  /* ---------------- notifications (in-page + Web Push) ---------------- */
  async function showLocal(title: string, body: string, url = './') {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, icon: './icon-192.png', data: { url }, tag: title });
    else new Notification(title, { body });
  }
  function runReminders() {
    const s = db.getSettings();
    if (!s.notifications.enabled) return;
    const now = Date.now();
    const subjects = new Map((db.list('subjects') as any[]).map((x) => [x.id, x.name]));
    const year = s.active_year_id;
    const cur = (rows: any[]) => rows.filter((r) => !r.academic_year_id || r.academic_year_id === year);
    const tz = s.timezone || systemTimeZone();
    const cands = buildReminders({ assignments: cur(db.list('assignments')), exams: cur(db.list('exams')), events: cur(db.list('events')), sessions: cur(db.list('study_sessions')), subjectName: (id) => (id ? subjects.get(id) ?? '' : '') }, s, tz, now - 86400000, now + 60000);
    const { fire, missed } = evaluateReminders(now, cands, db.reminderLog(now - 2 * 86400000));
    // When Web Push is set up, the server delivers reminders; the page only fills in while it is open.
    const pushOn = !!db.getMeta('push_endpoint');
    for (const c of fire) {
      db.create('notifications', { title: c.title, body: c.body, kind: c.kind, ref_type: c.refType, ref_id: c.refId, dedupe_key: c.key });
      if (!pushOn) void showLocal(c.title, c.body);
    }
    db.logReminders([...fire.map((c) => ({ key: c.key, status: 'fired' })), ...missed.map((c) => ({ key: c.key, status: 'missed' }))]);
  }
  setInterval(runReminders, 60000);
  setTimeout(runReminders, 3000);

  const api = {
    platform: 'web' as const,
    db: {
      list: async (t: string, q?: any) => db.list(t, q ?? {}),
      get: async (t: string, id: string) => db.get(t, id),
      create: async (t: string, row: any) => db.create(t, row),
      createMany: async (t: string, rows: any[]) => db.createMany(t, rows),
      update: async (t: string, id: string, patch: any) => db.update(t, id, patch),
      remove: async (t: string, id: string) => {
        if (t === 'resources') {
          const r = db.get('resources', id) as any;
          if (r?.stored_name && (db.list('resources', { where: { stored_name: r.stored_name } }) as any[]).length <= 1) await idbDel('files', r.stored_name);
        }
        return db.remove(t, id);
      },
      impact: async (t: string, id: string) => db.impact(t, id),
      updateMany: async (t: string, ids: string[], patch: any) => db.updateMany(t, ids, patch),
      counts: async () => db.counts(),
    },
    settings: { get: async () => db.getSettings(), set: async (p: any) => db.setSettings(p) },
    semesters: {
      start: async (id: string, input: any) => startNextSemester(db as any, id, input),
      undo: async (id: string) => undoSemesterStart(db as any, id),
    },
    examReports: {
      save: async (input: any) => saveExamReport(db as any, input),
      setInvalid: async (id: string, v: boolean) => setReportInvalid(db as any, id, v),
    },
    seasons: {
      save: async (input: any) => saveExamSeason(db as any, input),
      cancel: async (id: string, remove: boolean) => cancelExamSeason(db as any, id, remove),
    },
    years: {
      summary: async (id: string) => yearSummary(db, id),
      finish: async (id: string) => {
        const b = await webArchive(true);
        return { summary: finishYear(db, id, b), backup: b };
      },
      start: async (input: any) => startYear(db, input),
      activate: async (id: string) => activateYear(db, id),
      unlock: async (id: string, v: boolean) => unlockYear(db, id, v),
    },
    archive: {
      create: async () => ({ file: await webArchive(false) }),
      exportSettings: async () => (download(JSON.stringify(db.getSettings(), null, 1), `MYP settings ${stamp()}.json`, 'application/json'), true),
      exportAttachments: async () => {
        const files: Record<string, Uint8Array> = {};
        for (const k of await idbKeys('files')) files[k] = (await idbGet<Uint8Array>('files', k))!;
        download(zipSync(files).slice(), `MYP attachments ${stamp()}.zip`, 'application/zip');
        return { count: Object.keys(files).length };
      },
      exportDatabase: async () => (download(db.exportBytes().slice(), `myp-student-hub ${stamp()}.sqlite`, 'application/x-sqlite3'), true),
      inspect: async () => {
        const [f] = await pickFile('.mypbackup,.zip');
        if (!f) return null;
        const bytes = new Uint8Array(await f.arrayBuffer());
        pendingRestore = bytes;
        try {
          const e = unzipSync(bytes);
          const m = JSON.parse(strFromU8(e['manifest.json']));
          const errors: string[] = [];
          for (const [n, h] of Object.entries(m.files as Record<string, string>)) if (!e[n] || (await sha256(e[n])) !== h) errors.push(`Checksum mismatch: ${n}`);
          if (e['database.sqlite'] && !AppDatabase.integrityOk(SQL, e['database.sqlite'])) errors.push('Database integrity check failed');
          return { file: f.name, preview: { ok: !errors.length, errors, manifest: m, counts: m.counts ?? {}, attachments: Object.keys(e).filter((k) => k.startsWith('Resources/')).length } };
        } catch {
          return { file: f.name, preview: { ok: false, errors: ['Not a valid backup archive'], manifest: null, counts: {}, attachments: 0 } };
        }
      },
      restore: async () => {
        if (!pendingRestore) throw new Error('Choose a backup first');
        await webArchive(true, 'safety');
        const e = unzipSync(pendingRestore);
        if (e['database.sqlite']) await idbPut('kv', 'db', e['database.sqlite']);
        for (const [n, b] of Object.entries(e)) if (n.startsWith('Resources/') && !(await idbGet('files', n.slice(10)))) await idbPut('files', n.slice(10), b);
        setTimeout(() => location.reload(), 300);
        return { safety: 'downloaded' };
      },
    },
    backup: {
      create: async () => webArchive(false),
      saveAs: async () => (download(JSON.stringify(db.exportAll()), `MYP backup ${stamp()}.json`, 'application/json'), true),
      list: async () => (await idbKeys('kv')).filter((k) => k.startsWith('pre-migration')).map((k) => ({ file: k, name: k + '.sqlite', size: 0, created: '', kind: 'safety' })),
      inspect: async () => null,
      restore: async () => null,
      exportCsv: async () => {
        const files: Record<string, Uint8Array> = {};
        for (const t of ['assignments', 'assessments', 'focus_logs', 'events', 'reports'] as const) files[`${t}.csv`] = strToU8(toCsv(db.list(t) as any[]));
        download(zipSync(files).slice(), `MYP CSV ${stamp()}.zip`, 'application/zip');
        return true;
      },
    },
    app: {
      info: async () => ({ version: __APP_VERSION__, platform: 'web', arch: '', electron: '', timezone: db.getSettings().timezone || systemTimeZone(), dataDir: 'This device (browser storage)', dbFile: 'IndexedDB', schemaVersion: db.schemaVersion, migratedFrom, preMigrationBackup, selfTest: false, notificationsSupported: 'Notification' in window, loginItem: false, recovered: null }),
      openFolder: async () => false,
      openExternal: async (url: string) => void window.open(url, '_blank', 'noopener'),
      wipe: async () => (db.wipe(), {}),
      checkUpdate: async () => ({ status: 'not-configured', reason: 'The web app updates itself: when a new version is ready you are asked to reload.', current: __APP_VERSION__ }),
      downloadUpdate: async () => { throw new Error('Not available on the web'); },
      updateStatus: async () => ({ state: 'idle' }),
      openUpdate: async () => false,
      migrationInfo: async () => ({ migratedFrom, backup: preMigrationBackup }),
      exportPdf: async () => (window.print(), null),
    },
    notify: {
      test: async () => {
        if (!('Notification' in window)) throw new Error('This browser does not support notifications. On iPhone, add the app to your Home Screen first (Share → Add to Home Screen), then open it from there.');
        const p = await Notification.requestPermission();
        if (p !== 'granted') throw new Error('Notifications are not allowed. Enable them in Settings → Notifications → MYP Student Hub.');
        await subscribePush();
        await showLocal('MYP Student Hub notifications work', 'You will be reminded about deadlines like this.');
        return true;
      },
      snooze: async (id: string, m: number) => {
        const n = db.get('notifications', id) as any;
        if (n?.dedupe_key) db.logReminders([{ key: n.dedupe_key, status: 'snoozed', snooze_until: Date.now() + m * 60000 }]);
        db.update('notifications', id, { read: true, dismissed: true });
      },
      upcoming: async () => [],
      runNow: async () => runReminders(),
    },
    timer: { get: async () => timers.get(), command: async (c: any) => timers.command(c) },
    alarm: { state: async (_ringing: boolean) => undefined },
    cloud: {
      status: async () => {
        const e = effectiveCloud(db.getSettings().sync);
        const b = builtinCloud();
        const info = { mode: e.mode, buildMode: b.mode, webAppUrl: b.webAppUrl || location.origin + location.pathname, projectHost: e.url.replace(/^https:\/\//, '') };
        if (e.mode === 'none') return { configured: false, ...info, user: null, sync: null, persistentSession: true, deviceId };
        const c = await ensure();
        return { configured: true, ...info, user: await c.user().catch(() => null), sync: engine!.state, linkedUserId: engine!.linkedUserId(), persistentSession: true, deviceId };
      },
      cmd: async (cmd: string, a: any = {}) => {
        const c = await ensure();
        const u = async () => c.user();
        switch (cmd) {
          case 'signUp': return c.signUp(a.email, a.password, a.name, a.invite);
          case 'resendSignup': return c.resendSignup(a.email);
          case 'signIn': await c.signIn(a.email, a.password); return api.cloud.status();
          case 'signOut': engine?.stop(); await c.signOut(); return true;
          case 'signOutEverywhere': engine?.stop(); await c.signOutEverywhere(); return true;
          case 'resetPassword': return c.resetPassword(a.email);
          case 'changePassword': return c.changePassword(a.password);
          case 'completeReset': await c.completeReset(a.email, a.code, a.password); await startSync(); return api.cloud.status();
          case 'confirmSignup': await c.confirmSignup(a.email, a.code); return api.cloud.status();
          case 'preview': return engine!.linkPreview();
          case 'link': { await webArchive(true, 'before-cloud-link'); const r = await engine!.linkAndUpload(a.userId); const x = await u(); db.setSettings({ sync: { enabled: true, linked_user_id: x?.id ?? null, linked_email: x?.email ?? null } }); await startSync(); return r; }
          case 'adopt': { const x = await u(); if (!x) throw new Error('Sign in first.'); const r = await engine!.adoptAccount(x.id); db.setSettings({ sync: { enabled: true, linked_user_id: x.id, linked_email: x.email } }); await startSync(); return r; }
          case 'syncNow': return engine!.syncNow();
          case 'verify': return engine!.verifyUpload();
          case 'conflicts': return db.conflicts();
          case 'resolve': db.resolveConflict(a.id, a.keep); return engine!.syncNow();
          case 'devices': return c.devices();
          case 'removeDevice': return c.removeDevice(a.deviceId);
          case 'usage': return c.usage();
          case 'community': case 'leaderboard': case 'communityProfile': return communityCommand(c as any, cmd, a);
          case 'deleteAccount': engine?.stop(); await c.deleteAccount(); db.setMeta('linked_user_id', null); db.setSettings({ sync: { enabled: false, linked_user_id: null, linked_email: null } }); return true;
          case 'unlink': engine?.stop(); db.setMeta('linked_user_id', null); db.setSettings({ sync: { enabled: false } }); return true;
          case 'switchAccount': { await webArchive(true, 'before-account-switch'); const x = await u(); if (!x || x.id !== a.userId) throw new Error('Sign in first.'); engine?.stop(); db.resetForAccountSwitch(x, SYNCED_SETTINGS); await engine!.syncNow(); await startSync(); return engine!.state; }
          default: throw new Error('Unknown command');
        }
      },
    },
    // On iPhone the AI key is kept in memory only (never written to storage): it is gone when the app is closed.
    secret: { set: async (_k: string, v: string) => { aiKey = v || ''; }, has: async () => !!aiKey },
    aiCloud: {
      extract: async () => { throw new Error('Use the Mac app for cloud AI extraction.'); },
      chat: async (messages: any[]) => {
        const s = db.getSettings().ai_cloud;
        const why = cloudChatReady(s, !!aiKey);
        if (why) throw new Error(why);
        return cloudChat(fetch.bind(globalThis), s.base_url, s.model, aiKey, messages);
      },
    },
    files: {
      import: async (ctx: any) => {
        const files = await pickFile(ctx?.pdfOnly ? 'application/pdf' : '*/*', true);
        const out = [];
        for (const f of files) out.push(await storeFile(f.name, f.type, new Uint8Array(await f.arrayBuffer()), ctx?.subject_id ?? null, ctx?.assignment_id ?? null, ''));
        return out;
      },
      storeDocument: async (o: { purpose: string; name: string; mime: string; bytes: Uint8Array }) => ({ resource_id: (await storeFile(o.name, o.mime, o.bytes, null, null, o.purpose)).id }),
      pickDocument: async () => null,
      readResource: async (id: string) => {
        const r = db.get('resources', id) as any;
        if (!r?.stored_name) throw new Error('Resource not found');
        let b = await idbGet<Uint8Array>('files', r.stored_name);
        const linked = engine?.linkedUserId();
        if (!b && cloud && linked) {
          b = await cloud.transport().downloadFile!(cloudFilePath(linked, r));
          await idbPut('files', r.stored_name, b);
        }
        if (!b) throw new Error('This file is on your Mac. Turn on “Also upload attachments” in Account & Sync on the Mac to open it here.');
        return { name: r.original_name, mime: r.mime, bytes: toB64(b) };
      },
      open: async (id: string) => {
        const r = db.get('resources', id) as any;
        if (r?.kind === 'link') return void window.open(r.url, '_blank', 'noopener');
        const f = await api.files.readResource(id);
        window.open(URL.createObjectURL(new Blob([Uint8Array.from(atob(f.bytes), (c) => c.charCodeAt(0))], { type: f.mime })), '_blank');
      },
    },
    ics: {
      export: async (items: any[]) => (download(exportIcs(items, db.getSettings().timezone || systemTimeZone()), `MYP ${stamp()}.ics`, 'text/calendar'), true),
      pick: async () => {
        const [f] = await pickFile('.ics,text/calendar');
        return f ? parseIcs(await f.text(), db.getSettings().timezone || systemTimeZone()) : null;
      },
    },
    ai: {
      status: async () => ({ running: false, version: '', models: [], system: { ramGB: 0, arch: '', platform: 'web', appleSilicon: false, recommended: '', options: [] } }),
      chat: async () => { throw new Error('Local AI (Ollama) runs in the Mac app.'); },
      pull: async () => { throw new Error('Local AI (Ollama) runs in the Mac app.'); },
      abort: async () => {},
    },
    selfTestReady: () => {},
    on(channel: string, fn: (p: any) => void) {
      let set = listeners.get(channel);
      if (!set) listeners.set(channel, (set = new Set()));
      set.add(fn);
      return () => void set!.delete(fn);
    },
  };

  let pendingRestore: Uint8Array | null = null;
  let aiKey = '';
  async function storeFile(name: string, mime: string, bytes: Uint8Array, subject_id: string | null, assignment_id: string | null, notes: string) {
    if (bytes.length > 50 * 1024 * 1024) throw new Error('Files must be smaller than 50 MB.');
    const stored = `${uid()}-${name.normalize('NFC').replace(/[^\p{L}\p{N}._\- ()]/gu, '_').slice(0, 180)}`;
    await idbPut('files', stored, bytes);
    return db.create('resources', { title: name.replace(/\.[^.]+$/, '').slice(0, 200), kind: 'file', stored_name: stored, original_name: name.slice(0, 300), size: bytes.length, mime: mime || 'application/octet-stream', subject_id, assignment_id, notes });
  }
  /** Full backup archive in the same format as the Mac app, downloaded to the device (Files app on iPhone). */
  async function webArchive(silentName: boolean | string, kind = 'full') {
    const files: Record<string, Uint8Array> = {};
    const s: any = db.getSettings();
    files['settings.json'] = strToU8(JSON.stringify({ ...s, sync: { ...s.sync, anon_key: '', linked_user_id: null, linked_email: null, enabled: false } }));
    files['database.sqlite'] = db.exportBytes();
    files['export.json'] = strToU8(JSON.stringify(db.exportAll()));
    for (const k of await idbKeys('files')) files['Resources/' + k] = (await idbGet<Uint8Array>('files', k))!;
    const hashes: Record<string, string> = {};
    for (const [k, v] of Object.entries(files)) hashes[k] = await sha256(v);
    const manifest = { kind: 'myp-student-hub/full-backup', app_version: __APP_VERSION__, schema_version: db.schemaVersion, created_at: new Date().toISOString(), counts: db.counts(), files: hashes, includes_attachments: true };
    const name = `${typeof silentName === 'string' ? silentName : kind}-${stamp()}.mypbackup`;
    download(zipSync({ ...files, 'manifest.json': strToU8(JSON.stringify(manifest)) }).slice(), name, 'application/zip');
    return name;
  }
  async function subscribePush() {
    const vapid = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!vapid || !reg || !('PushManager' in window)) return;
    const key = Uint8Array.from(atob(vapid.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (vapid.length % 4)) % 4)), (c) => c.charCodeAt(0));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const j = sub.toJSON() as any;
    db.setMeta('push_endpoint', j.endpoint);
    const c = await ensure().catch(() => null);
    if (c && (await c.user())) await c.registerDevice(deviceId!, /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : 'Browser', 'web', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
  }

  (window as any).api = api;
  void startSync();
  void TABLE_NAMES;
}
