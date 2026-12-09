import { APP_BUILD } from './version';
import type { AppDatabase } from './db-core';
import { SCHEMA_VERSION } from './db-core';
import { TABLE_NAMES, defaultSettings } from './schema';
import { resolveTimer } from './studytimer';

/**
 * Sync engine: local-first database ⇄ cloud (Supabase). Changes are queued in a persistent outbox, pushed with the
 * revision they were based on, and pulled by server revision. The server reports conflicts instead of overwriting.
 *  - grades, reports, notes, timetables, subjects, years, periods, IB core: BOTH versions are kept until the student chooses
 *  - timer state: deterministic merge (a stop beats a stale "running")
 *  - everything else: the most recently edited version wins
 * Protocol version 1. Cloud schema version 1.
 */
export const SYNC_PROTOCOL_VERSION = 1;
class UpdateRequired extends Error {
  constructor() {
    super('UPDATE_REQUIRED');
  }
}
export const CRITICAL_TABLES = new Set(['assessments', 'reports', 'notes', 'timetables', 'academic_years', 'academic_periods', 'subjects', 'core_items', 'settings']);
/** Settings that follow the account; others (theme, sync credentials, AI providers, background behaviour) stay per device. */
export const SYNCED_SETTINGS = ['onboarded', 'profile', 'timezone', 'study', 'notifications', 'timer', 'active_year_id', 'grading', 'locale', 'defaults', 'nav', 'study_timer', 'gamification', 'calendar'] as const;

export interface Change {
  tbl: string;
  id: string;
  data: Record<string, unknown> | null;
  deleted: boolean;
  base_rev: number;
  client_updated_at: string | null;
  device_id: string;
  schema_version: number;
  /** App build (2.2.2 → 20202): the cloud refuses overwrites of records saved by a newer build. */
  client_build?: number;
  force?: boolean;
}
export interface PushResult {
  tbl: string;
  id: string;
  status: 'ok' | 'unchanged' | 'conflict';
  rev: number;
  data?: Record<string, unknown> | null;
  deleted?: boolean;
  client_updated_at?: string | null;
}
export interface RemoteRow {
  tbl: string;
  id: string;
  data: Record<string, unknown> | null;
  deleted: boolean;
  rev: number;
  client_updated_at: string | null;
  device_id: string | null;
  schema_version: number;
}
export interface SyncTransport {
  userId(): Promise<string | null>;
  push(changes: Change[]): Promise<PushResult[]>;
  pull(sinceRev: number, limit: number): Promise<RemoteRow[]>;
  counts(): Promise<Record<string, number>>;
  subscribe?(onChange: () => void): () => void;
  uploadFile?(path: string, bytes: Uint8Array, mime: string): Promise<void>;
  listFiles?(prefix: string): Promise<{ name: string; size: number }[]>;
  downloadFile?(path: string): Promise<Uint8Array>;
}

export type SyncStatus = 'disabled' | 'synced' | 'syncing' | 'pending' | 'offline' | 'error' | 'conflict' | 'update_required' | 'account_mismatch' | 'not_linked' | 'quota';
export interface SyncState {
  status: SyncStatus;
  lastSyncAt: string | null;
  pending: number;
  conflicts: number;
  message: string;
}

/**
 * Synced settings are merged key by key instead of raising a conflict: a key still at its default on one side takes the
 * other side's value (a freshly connected device never overrides the account's choices), and a key customised on both
 * sides takes the most recently saved one. Preferences never block sync or ask for review.
 */
export function mergeSyncedSettings(local: Record<string, any>, remote: Record<string, any>, defaults: Record<string, any>, localNewer: boolean) {
  const out: Record<string, any> = {};
  for (const k of SYNCED_SETTINGS) {
    const l = local[k], r = remote[k], d = defaults[k];
    if (!(k in remote)) out[k] = l;
    else if (!(k in local)) out[k] = r;
    else if (same(l, r)) out[k] = l;
    else if (same(l, d)) out[k] = r;
    else if (same(r, d)) out[k] = l;
    else out[k] = localNewer ? l : r;
  }
  return out;
}

const pickSettings = (s: Record<string, any>) => Object.fromEntries(SYNCED_SETTINGS.filter((k) => k in s).map((k) => [k, s[k]]));
const strip = (o: any) => {
  if (!o || typeof o !== 'object') return o;
  const { updated_at, created_at, ...rest } = o;
  return rest;
};
const same = (a: unknown, b: unknown) => JSON.stringify(strip(a)) === JSON.stringify(strip(b));

export class SyncEngine {
  state: SyncState = { status: 'disabled', lastSyncAt: null, pending: 0, conflicts: 0, message: '' };
  onState: (s: SyncState) => void = () => {};
  private running: Promise<SyncState> | null = null;
  private unsub: (() => void) | null = null;

  constructor(private db: AppDatabase, private transport: SyncTransport, private deviceId: string) {}

  private set(p: Partial<SyncState>) {
    this.state = { ...this.state, ...p, pending: this.db.outboxCount(), conflicts: this.db.conflicts().length };
    this.onState(this.state);
    return this.state;
  }

  linkedUserId() {
    return this.db.getMeta('linked_user_id');
  }

  /** Counts on both sides so the student can see what will happen before linking. */
  async linkPreview() {
    const uid = await this.transport.userId();
    if (!uid) throw new Error('Sign in first.');
    const local = this.db.counts();
    const remote = await this.transport.counts();
    const localTotal = Object.values(local).reduce((a, b) => a + b, 0);
    const remoteTotal = Object.values(remote).reduce((a, b) => a + b, 0);
    const linked = this.linkedUserId();
    return { userId: uid, local, remote, localTotal, remoteTotal, alreadyLinkedTo: linked, mismatch: !!linked && linked !== uid };
  }

  /**
   * First-time link of THIS device's data to the signed-in account. Must be called only after the student confirmed the
   * preview. Safe to retry: records keep their ids, so a repeated upload updates instead of duplicating.
   */
  async linkAndUpload(confirmUserId: string) {
    const uid = await this.transport.userId();
    if (!uid || uid !== confirmUserId) throw new Error('The signed-in account changed. Review the preview again.');
    const linked = this.linkedUserId();
    if (linked && linked !== uid) throw new Error('This device is linked to a different account. Use “Switch account” instead.');
    this.db.setMeta('linked_user_id', uid);
    this.db.queueAllForUpload();
    for (let i = 0; i < 200 && this.db.outboxCount() > 0; i++) {
      const s = await this.syncNow();
      if (s.status === 'error' || s.status === 'offline' || s.status === 'update_required') break;
    }
    return this.verifyUpload();
  }

  /** Every local record must exist in the cloud. Returns per-table comparison. */
  async verifyUpload() {
    const local = this.db.counts();
    const remote = await this.transport.counts();
    const rows = TABLE_NAMES.filter((t) => t !== 'notifications').map((t) => ({ table: t, local: local[t] ?? 0, cloud: remote[t] ?? 0 }));
    const ok = rows.every((r) => r.cloud >= r.local) && this.db.outboxCount() === 0;
    return { ok, rows, pending: this.db.outboxCount() };
  }

  /** Download-only start for a device that has no local data of its own (e.g. a new iPhone). */
  async adoptAccount(uid: string) {
    const linked = this.linkedUserId();
    if (linked && linked !== uid) throw new Error('This device is linked to a different account.');
    const localTotal = Object.entries(this.db.counts()).filter(([t]) => t !== 'notifications').reduce((a, [, b]) => a + b, 0);
    if (localTotal > 0 && !linked) throw new Error('This device already has academic data. Review the merge preview first.');
    this.db.setMeta('linked_user_id', uid);
    return this.syncNow();
  }

  start(intervalMs = 60000) {
    this.unsub?.();
    const off = this.transport.subscribe?.(() => void this.syncNow());
    const iv = setInterval(() => void this.syncNow(), intervalMs);
    this.unsub = () => {
      off?.();
      clearInterval(iv);
    };
    return this.syncNow();
  }
  stop() {
    this.unsub?.();
    this.unsub = null;
    this.set({ status: 'disabled', message: 'Sync is off.' });
  }

  syncNow(): Promise<SyncState> {
    if (!this.running) this.running = this.run().finally(() => (this.running = null));
    return this.running;
  }

  private async run(): Promise<SyncState> {
    const linked = this.linkedUserId();
    if (!linked) return this.set({ status: 'not_linked', message: 'Link this device to your account to start syncing.' });
    let uid: string | null;
    try {
      uid = await this.transport.userId();
    } catch {
      return this.set({ status: 'offline', message: 'Offline — changes are saved on this device and will sync later.' });
    }
    if (!uid) return this.set({ status: 'error', message: 'Signed out. Sign in to resume syncing.' });
    if (uid !== linked) return this.set({ status: 'account_mismatch', message: 'This device’s data belongs to a different account. Nothing was uploaded.' });
    this.set({ status: 'syncing', message: 'Syncing…' });
    try {
      // A full cloud allowance only blocks uploading NEW data: changes stay queued on this device (nothing is deleted)
      // and downloading from other devices keeps working.
      let quota = '';
      const push = async () => {
        try {
          await this.pushAll();
        } catch (e: any) {
          // The cloud refuses writes from an app version older than the record (or than the project's minimum).
          // Nothing was acknowledged, so every change stays queued on this device for after the update.
          if (/UPDATE_REQUIRED/.test(String(e?.message ?? e))) throw new UpdateRequired();
          if (!/QUOTA_EXCEEDED/.test(String(e?.message ?? e))) throw e;
          quota = 'Your cloud space is full, so new changes are saved on this device only (nothing was deleted). Free space by deleting old attachments or records, or ask the app owner to raise your limit.';
        }
      };
      await push();
      const r = await this.pullAll();
      if (r === 'update_required') return this.set({ status: 'update_required', message: 'Another device uses a newer version of MYP Student Hub. Update this app to keep syncing; nothing was changed.' });
      await push(); // anything re-queued while resolving
      if (quota) return this.set({ status: 'quota', lastSyncAt: new Date().toISOString(), message: quota });
      const conflicts = this.db.conflicts().length;
      return this.set({ status: conflicts ? 'conflict' : this.db.outboxCount() ? 'pending' : 'synced', lastSyncAt: new Date().toISOString(), message: conflicts ? `${conflicts} change${conflicts === 1 ? '' : 's'} need your review.` : 'Up to date.' });
    } catch (e: any) {
      if (e instanceof UpdateRequired) return this.set({ status: 'update_required', message: 'A newer version of Student Hub has saved some of your records. Update this app to keep syncing — your changes are kept on this device and nothing was overwritten.' });
      const msg = String(e?.message ?? e);
      const offline = /fetch|network|offline|ECONN|Failed to fetch|timeout/i.test(msg);
      return this.set({ status: offline ? 'offline' : 'error', message: offline ? 'Offline — changes are queued and will sync when you reconnect.' : `Sync failed: ${msg}` });
    }
  }

  private localData(tbl: string, id: string): Record<string, unknown> | null {
    if (tbl === 'settings') return pickSettings(this.db.getSettings() as any);
    return (this.db.get(tbl, id) as Record<string, unknown> | null) ?? null;
  }

  private applyRemote(row: { tbl: string; id: string; data: Record<string, unknown> | null; deleted: boolean }) {
    if (row.tbl === 'settings') {
      if (row.data && !row.deleted) this.db.setSettings(pickSettings(row.data), { remote: true });
      return;
    }
    if (!(TABLE_NAMES as string[]).includes(row.tbl)) return; // unknown table from a newer version: ignored safely
    this.db.applyRemote(row.tbl, row.id, row.deleted ? null : row.data);
  }

  /** Decide what to do when both sides changed the same record. */
  private resolve(tbl: string, id: string, local: Record<string, unknown> | null, remote: { data: Record<string, unknown> | null; deleted: boolean; rev: number; client_updated_at?: string | null; device_id?: string | null }) {
    const remoteData = remote.deleted ? null : remote.data;
    this.db.setRev(tbl, id, remote.rev);
    if (same(local, remoteData)) return 'same';
    if (tbl === 'settings' && local && remoteData) {
      const localNewer = String((this.db.getSettings() as any).updated_at ?? '') >= (remote.client_updated_at ? new Date(remote.client_updated_at).toISOString() : '');
      const merged = mergeSyncedSettings(local, remoteData, pickSettings(defaultSettings() as any), localNewer);
      this.db.setSettings(merged as any, { remote: true });
      if (!same(merged, pickSettings(remoteData))) this.db.requeue(tbl, id);
      return 'merged';
    }
    if (tbl === 'timers' && local && remoteData) {
      const winner = resolveTimer(local as any, remoteData as any);
      if (winner === local) this.db.requeue(tbl, id);
      else this.applyRemote({ tbl, id, data: remoteData, deleted: false });
      return 'merged';
    }
    if (CRITICAL_TABLES.has(tbl)) {
      // Keep the local version in place and the cloud version in the conflict list; nothing is lost.
      this.db.addConflict(tbl, id, local, remoteData);
      this.db.setMeta(`conflict-from:${tbl}:${id}`, JSON.stringify({ device_id: remote.device_id ?? null, at: remote.client_updated_at ?? null }));
      return 'conflict';
    }
    const localTime = String((local as any)?.updated_at ?? '');
    const remoteTime = remote.client_updated_at ? new Date(remote.client_updated_at).toISOString() : '';
    if (local && localTime >= remoteTime) {
      this.db.requeue(tbl, id);
      return 'local';
    }
    this.applyRemote({ tbl, id, data: remoteData, deleted: remote.deleted });
    return 'remote';
  }

  private async pushAll() {
    for (let round = 0; round < 50; round++) {
      const entries = this.db.outbox(400);
      if (!entries.length) return;
      const maxSeq = entries[entries.length - 1].seq;
      const latest = new Map<string, { tbl: string; id: string }>();
      for (const e of entries) latest.set(`${e.tbl}\u0000${e.row_id}`, { tbl: e.tbl, id: e.row_id });
      const changes: Change[] = [...latest.values()].map(({ tbl, id }) => {
        const data = this.localData(tbl, id);
        return { tbl, id, data, deleted: data === null, base_rev: this.db.getRev(tbl, id), client_updated_at: (data as any)?.updated_at ?? new Date().toISOString(), device_id: this.deviceId, schema_version: SCHEMA_VERSION, client_build: APP_BUILD };
      });
      const results = await this.transport.push(changes);
      this.db.ackOutbox(maxSeq);
      for (const r of results) {
        if (r.status === 'conflict') this.resolve(r.tbl, r.id, this.localData(r.tbl, r.id), { data: r.data ?? null, deleted: !!r.deleted, rev: r.rev, client_updated_at: r.client_updated_at, device_id: (r as any).device_id ?? null });
        else this.db.setRev(r.tbl, r.id, r.rev);
      }
      this.db.persist();
    }
  }

  private async pullAll(): Promise<'ok' | 'update_required'> {
    let since = Number(this.db.getMeta('last_rev') ?? 0);
    for (let page = 0; page < 1000; page++) {
      const rows = await this.transport.pull(since, 500);
      if (!rows.length) return 'ok';
      if (rows.some((r) => r.schema_version > SCHEMA_VERSION)) return 'update_required';
      for (const row of rows) {
        if (this.db.getRev(row.tbl, row.id) >= row.rev) continue; // our own echo
        if (this.db.hasPending(row.tbl, row.id)) this.resolve(row.tbl, row.id, this.localData(row.tbl, row.id), row);
        else {
          this.applyRemote(row);
          this.db.setRev(row.tbl, row.id, row.rev);
        }
      }
      since = rows[rows.length - 1].rev;
      this.db.setMeta('last_rev', String(since));
      if (rows.length < 500) return 'ok';
    }
    return 'ok';
  }

  /** Result of the last document upload (records sync and file sync are reported separately). */
  fileState: FileSyncState = { status: 'idle', at: null, uploaded: 0, pending: 0, failed: [] };

  /** Upload private documents (only when the student allowed document sync). Never re-uploads the same file. */
  async uploadFiles(userId: string, readFile: (storedName: string) => Promise<Uint8Array | null>) {
    if (!this.transport.uploadFile) return { uploaded: 0, failed: [] as string[] };
    let uploaded = 0;
    const failed: string[] = [];
    const failures: FileSyncState['failed'] = [];
    const todo = (this.db.list('resources') as any[]).filter((r) => r.kind === 'file' && r.stored_name && !this.db.getMeta('file:' + r.stored_name));
    this.fileState = { ...this.fileState, status: todo.length ? 'uploading' : this.fileState.status, pending: todo.length };
    for (const r of todo) {
      try {
        const bytes = await readFile(r.stored_name);
        if (!bytes) throw new Error('the file is missing on this device');
        if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error(`larger than the ${MAX_UPLOAD_BYTES / 1048576} MB limit for one document`);
        // Content-addressed: the same document attached twice (or to several items) is uploaded and stored once.
        const rel = `resources/sha256-${await sha256Hex(bytes)}`;
        if (!this.db.getMeta('blob:' + rel)) {
          await this.transport.uploadFile(`${userId}/${rel}`, bytes, r.mime || 'application/octet-stream');
          this.db.setMeta('blob:' + rel, '1');
        }
        if (r.cloud_path !== rel) this.db.update('resources', r.id, { cloud_path: rel } as any);
        this.db.setMeta('file:' + r.stored_name, '1');
        uploaded++;
      } catch (e: any) {
        const reason = friendlyFileError(String(e?.message ?? e));
        failed.push(`${r.original_name}: ${reason}`);
        failures.push({ name: String(r.original_name ?? r.stored_name), reason });
      }
    }
    this.fileState = { status: failures.length ? 'failed' : 'ok', at: new Date().toISOString(), uploaded, pending: failures.length, failed: failures.slice(0, 50) };
    return { uploaded, failed };
  }

  /** Every local document must be in the cloud: compares this device's files with the account's stored files. */
  async verifyFiles(userId: string, readFile: (storedName: string) => Promise<Uint8Array | null>) {
    const files = (this.db.list('resources') as any[]).filter((r) => r.kind === 'file' && r.stored_name);
    if (!this.transport.listFiles) return { checked: false, total: files.length, present: 0, missing: [] as string[] };
    const remote = new Map((await this.transport.listFiles(`${userId}/resources`)).map((f) => [f.name, f.size]));
    const missing: string[] = [];
    let present = 0;
    for (const r of files) {
      let rel = r.cloud_path as string;
      if (!rel) {
        const bytes = await readFile(r.stored_name);
        rel = bytes ? `resources/sha256-${await sha256Hex(bytes)}` : `resources/${r.stored_name}`;
      }
      const size = remote.get(`${userId}/${rel}`) ?? remote.get(`${userId}/resources/${r.stored_name}`);
      if (size === undefined || (r.size > 0 && size > 0 && size !== r.size)) missing.push(String(r.original_name ?? r.stored_name));
      else present++;
    }
    return { checked: true, total: files.length, present, missing };
  }
}

export const MAX_UPLOAD_BYTES = 20 * 1048576;
export interface FileSyncState {
  status: 'idle' | 'uploading' | 'ok' | 'failed';
  at: string | null;
  uploaded: number;
  pending: number;
  failed: { name: string; reason: string }[];
}
/** Storage errors in words a student can act on. */
export function friendlyFileError(m: string): string {
  if (/row-level security|policy|quota|exceeded|too large|payload/i.test(m)) return 'your cloud space for documents is full (or the file is too large)';
  if (/fetch|network|timeout|ECONN|offline/i.test(m)) return 'no connection — it will retry';
  if (/jwt|unauthor|401|403/i.test(m)) return 'signed out — sign in again';
  return m.slice(0, 160);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Where a synced resource's file lives in the owner's private storage (2.0.0 uploads used the stored name). */
export function cloudFilePath(userId: string, r: { stored_name: string; cloud_path?: string }) {
  return `${userId}/${r.cloud_path || 'resources/' + r.stored_name}`;
}
