import { communityCommand, COMMUNITY_CMDS } from '../shared/community';
import { createClient } from '@supabase/supabase-js';
import os from 'node:os';
import type { AppDatabase } from './db';
import { SecureStore } from './secure';
import { createCloud, validateConfig } from '../shared/cloud';
import { FakeCloud, type CloudApi } from './fake-cloud';
import { SyncEngine, SYNCED_SETTINGS, type SyncState } from '../shared/sync';
import { buildReminders } from '../shared/reminders';
import { uid } from '../shared/dates';
import { effectiveCloud, builtinCloud } from '../shared/build-config';

/** Account + sync for the Mac app. Lives in the main process: the renderer never sees tokens. */
export class CloudService {
  cloud: CloudApi | null = null;
  engine: SyncEngine | null = null;
  deviceId: string;
  onState: (s: SyncState) => void = () => {};
  private configKey = '';

  /** fakeUrl: test-only loopback server (scripts/fake-cloud-server.mjs); main.ts passes it only when MYP_TEST=1. */
  constructor(private db: AppDatabase, private secure: SecureStore, private readFile: (storedName: string) => Promise<Uint8Array | null>, private fakeUrl?: string) {
    let id = db.getMeta('device_id');
    if (!id) {
      id = 'mac-' + uid();
      db.setMeta('device_id', id);
    }
    this.deviceId = id;
  }

  cfg() {
    if (this.fakeUrl) return { mode: 'builtin' as const, url: this.fakeUrl, anonKey: 'test-only' };
    return effectiveCloud(this.db.getSettings().sync);
  }
  configured() {
    return this.cfg().mode !== 'none';
  }

  async ensure(): Promise<CloudApi> {
    const s = this.cfg();
    if (s.mode === 'none') throw new Error('This copy of Student Hub has no cloud configured. Everything still works on this Mac.');
    const key = s.url + '|' + s.anonKey;
    if (this.cloud && key === this.configKey) return this.cloud;
    if (this.fakeUrl) {
      this.cloud = new FakeCloud(this.fakeUrl, { get: (k) => this.secure.get(k), set: (k, v) => this.secure.set(k, v), remove: (k) => this.secure.remove(k) });
      this.engine = new SyncEngine(this.db, this.cloud.transport(), this.deviceId);
      this.engine.onState = (st) => this.onState(st);
      this.configKey = key;
      return this.cloud;
    }
    // Automated tests (MYP_TEST=1) may only use the loopback fake cloud, never a real project.
    if (process.env.MYP_TEST === '1') throw new Error('Test mode: real cloud projects are blocked.');
    const err = validateConfig({ url: s.url, anonKey: s.anonKey });
    if (err) throw new Error(err);
    this.engine?.stop();
    const storage = { getItem: (k: string) => this.secure.get('sb:' + k), setItem: (k: string, v: string) => this.secure.set('sb:' + k, v), removeItem: (k: string) => this.secure.remove('sb:' + k) };
    this.cloud = await createCloud(createClient, { url: s.url, anonKey: s.anonKey }, storage, { redirectTo: undefined });
    this.engine = new SyncEngine(this.db, this.cloud.transport(), this.deviceId);
    this.engine.onState = (st) => this.onState(st);
    this.configKey = key;
    return this.cloud;
  }

  async status() {
    const b = builtinCloud();
    const info = { mode: this.cfg().mode, buildMode: b.mode, webAppUrl: b.webAppUrl, projectHost: this.cfg().url.replace(/^https:\/\//, '') };
    if (!this.configured()) return { configured: false, ...info, user: null, sync: null, persistentSession: this.secure.persistent, secure: this.secure.status(), deviceId: this.deviceId };
    const c = await this.ensure();
    const user = await c.user().catch(() => null);
    return { configured: true, ...info, user, sync: this.engine!.state, linkedUserId: this.engine!.linkedUserId(), persistentSession: this.secure.persistent, secure: this.secure.status(), fileSync: this.db.getSettings().sync.include_documents ? this.engine!.fileState : null, deviceId: this.deviceId };
  }

  async startIfLinked() {
    if (!this.configured() || !this.db.getSettings().sync.enabled) return;
    try {
      const c = await this.ensure();
      if (!(await c.user()) || !this.engine!.linkedUserId()) return;
      await this.engine!.start(60000);
      await c.registerDevice(this.deviceId, os.hostname().replace(/\.local$/, ''), 'macos').catch(() => {});
      await this.afterSync();
    } catch (e) {
      console.error('[cloud]', e);
    }
  }

  /** After a successful sync: upload documents (if allowed) and server-side reminders for the iPhone. */
  async afterSync() {
    const c = this.cloud;
    const e = this.engine;
    const u = await c?.user();
    if (!c || !e || !u || e.state.status !== 'synced') return;
    const s = this.db.getSettings();
    if (s.sync.include_documents)
      await e.uploadFiles(u.id, this.readFile).catch((err) => {
        e.fileState = { status: 'failed', at: new Date().toISOString(), uploaded: 0, pending: e.fileState.pending, failed: [{ name: 'Documents', reason: String(err?.message ?? err) }] };
      });
    if (s.sounds.deliver_on !== 'this_device' && s.notifications.enabled) {
      const now = Date.now();
      const subjects = new Map((this.db.list('subjects') as any[]).map((x) => [x.id, x.name]));
      const tz = s.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
      const rows = buildReminders({ assignments: this.db.list('assignments') as any, exams: this.db.list('exams') as any, events: this.db.list('events') as any, sessions: this.db.list('study_sessions') as any, subjectName: (id) => (id ? subjects.get(id) ?? '' : '') }, s, tz, now + 60000, now + 14 * 86400000)
        .filter((r) => !['daily', 'weekly', 'overdue'].includes(r.refType))
        .map((r) => ({ key: r.key, fire_at: new Date(r.fireAt).toISOString(), title: r.title, body: r.body, url: r.refType === 'assignment' ? `/#/task/${r.refId}` : '/#/today' }));
      await c.upsertPushReminders(rows).catch(() => {});
    }
  }

  /** Remove every stored session token (real and test cloud). Recorded as revoked if the Keychain refuses the rewrite. */
  private async forgetSession() {
    await this.secure.clear('sb:');
    await this.secure.clear('fake:');
  }

  async handle(cmd: string, a: any = {}) {
    // Asking the Keychain again does not need a cloud connection.
    if (cmd === 'retryKeychain') return this.secure.retry();
    const c = await this.ensure();
    if (COMMUNITY_CMDS.has(cmd)) return communityCommand(c as any, cmd, a);
    switch (cmd) {
      case 'signUp':
        return c.signUp(a.email, a.password, a.name, a.invite);
      case 'resendSignup':
        return c.resendSignup(a.email);
      case 'signIn':
        await c.signIn(a.email, a.password);
        return this.status();
      case 'signOut':
        this.engine?.stop();
        try {
          await c.signOut();
        } finally {
          // Even if the server could not be told (offline), this device forgets the session for good.
          await this.forgetSession();
        }
        return this.status();
      case 'signOutEverywhere':
        this.engine?.stop();
        try {
          await c.signOutEverywhere();
        } finally {
          // Even if the server could not be told (offline), this device forgets the session for good.
          await this.forgetSession();
        }
        return this.status();
      case 'resetPassword':
        return c.resetPassword(a.email);
      case 'changePassword':
        return c.changePassword(a.password);
      case 'completeReset':
        await c.completeReset(a.email, a.code, a.password);
        await this.startIfLinked();
        return this.status();
      case 'confirmSignup':
        await c.confirmSignup(a.email, a.code);
        return this.status();
      case 'preview':
        return this.engine!.linkPreview();
      case 'link': {
        const r = await this.engine!.linkAndUpload(a.userId);
        const u = await c.user();
        this.db.setSettings({ sync: { enabled: true, linked_user_id: u?.id ?? null, linked_email: u?.email ?? null } });
        await this.startIfLinked();
        return r;
      }
      case 'adopt': {
        const u = await c.user();
        if (!u) throw new Error('Sign in first.');
        const r = await this.engine!.adoptAccount(u.id);
        this.db.setSettings({ sync: { enabled: true, linked_user_id: u.id, linked_email: u.email } });
        await this.startIfLinked();
        return r;
      }
      case 'syncNow': {
        const st = await this.engine!.syncNow();
        await this.afterSync();
        return st;
      }
      case 'verify': {
        // Records and documents are checked separately, so "records verified" never hides a missing file.
        const records = await this.engine!.verifyUpload();
        const u = await c.user();
        const files = this.db.getSettings().sync.include_documents && u ? await this.engine!.verifyFiles(u.id, this.readFile) : null;
        return { ...records, ok: records.ok && (!files || files.missing.length === 0), recordsOk: records.ok, files, fileSync: this.engine!.fileState };
      }
      case 'conflicts': {
        // Which device made the other version, and when (device names come from the account's device list).
        const names = new Map<string, string>(((await c.devices().catch(() => [])) as any[]).map((d) => [d.device_id, d.name || d.platform || 'another device']));
        return this.db.conflicts().map((x) => {
          let from: any = null;
          try {
            from = JSON.parse(this.db.getMeta(`conflict-from:${x.tbl}:${x.row_id}`) ?? 'null');
          } catch {
            /* none recorded (conflict from an older version) */
          }
          return { ...x, from_device: from?.device_id ? names.get(from.device_id) ?? 'another device' : null, from_at: from?.at ?? null };
        });
      }
      case 'resolve':
        this.db.resolveConflict(a.id, a.keep);
        return this.engine!.syncNow();
      case 'devices':
        return c.devices();
      case 'removeDevice':
        return c.removeDevice(a.deviceId);
      case 'usage':
        return c.usage();
      case 'deleteAccount':
        this.engine?.stop();
        await c.deleteAccount();
        await this.forgetSession();
        this.db.setMeta('linked_user_id', null);
        this.db.setSettings({ sync: { enabled: false, linked_user_id: null, linked_email: null } });
        return true;
      case 'unlink':
        this.engine?.stop();
        this.db.setMeta('linked_user_id', null);
        this.db.setSettings({ sync: { enabled: false, linked_user_id: null, linked_email: null } });
        return true;
      case 'switchAccount': {
        // Caller has already written a verified backup. Local data is replaced by the signed-in account's cloud data.
        const u = await c.user();
        if (!u || u.id !== a.userId) throw new Error('Sign in to the account you want to switch to first.');
        this.engine?.stop();
        this.db.resetForAccountSwitch(u, SYNCED_SETTINGS);
        await this.engine!.syncNow();
        await this.startIfLinked();
        return this.engine!.state;
      }
      default:
        throw new Error('Unknown cloud command');
    }
  }
}
