import type { SupabaseClient } from '@supabase/supabase-js';
import type { SyncTransport, Change, PushResult, RemoteRow } from './sync';

/**
 * Supabase-backed accounts and sync. Uses ONLY the project URL and the publishable anon key; all data access is
 * enforced by Row Level Security on the server. Never put the service-role key in an app.
 */
export interface CloudConfig {
  url: string;
  anonKey: string;
}
export const CLOUD_URL_RE = /^https:\/\/[a-z0-9-]+\.supabase\.co$|^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/;

export function validateConfig(c: CloudConfig): string | null {
  if (!CLOUD_URL_RE.test(c.url)) return 'The project URL should look like https://abcdefgh.supabase.co';
  if (!c.anonKey || c.anonKey.length < 20) return 'Paste the project’s publishable (anon) key.';
  try {
    const payload = JSON.parse(atob(c.anonKey.split('.')[1] ?? ''));
    if (payload?.role === 'service_role') return 'That is the SERVICE ROLE key. Never put it in an app — use the anon/publishable key.';
  } catch {
    /* new-style publishable keys (sb_publishable_…) are not JWTs */
  }
  if (/^sb_secret_/.test(c.anonKey)) return 'That is a SECRET key. Use the publishable key (sb_publishable_…) instead.';
  return null;
}

export interface AuthStorage {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
}

export async function createCloud(createClient: typeof import('@supabase/supabase-js').createClient, cfg: CloudConfig, storage: AuthStorage, opts: { redirectTo?: string; isBrowser?: boolean } = {}) {
  const err = validateConfig(cfg);
  if (err) throw new Error(err);
  const sb = createClient(cfg.url, cfg.anonKey, {
    auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: !!opts.isBrowser, flowType: 'pkce' },
    realtime: { params: { eventsPerSecond: 5 } },
  });
  return new Cloud(sb, opts.redirectTo);
}

export const INVITE_REFUSED = 'That invitation code isn’t valid, has expired or was already used. Ask the person who invited you for a new code.';
/** Invitation codes: 16 letters and digits, usually written in groups of four (ABCD-EFGH-JKLM-NPQR). */
export const normaliseInvite = (c: string) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const inviteLooksValid = (c: string) => normaliseInvite(c).length === 16;

/** Turn Supabase Auth errors into messages a student can act on. Never includes keys or internal detail. */
export function friendlyAuthError(e: unknown): Error {
  const m = String((e as any)?.message ?? e ?? '');
  const status = (e as any)?.status;
  if (/rate limit|too many|429|over_email_send_rate_limit/i.test(m) || status === 429) return new Error('Too many attempts right now. Wait a few minutes and try again.');
  if (/already registered|already exists|user_already_exists/i.test(m)) return new Error('An account with this email already exists. Sign in instead, or use “Forgot password”.');
  if (/email not confirmed/i.test(m)) return new Error('Confirm your email first: type the 6-digit code we sent you.');
  if (/invalid login credentials/i.test(m)) return new Error('Wrong email or password.');
  if (/expired|invalid.*(otp|token)|token.*(expired|invalid)|otp/i.test(m)) return new Error('That code is wrong or has expired. Request a new one.');
  if (/password.*(weak|short|at least)|weak_password/i.test(m)) return new Error('Choose a stronger password: at least 10 characters, not a common one.');
  if (/invalid.*email|email.*invalid|unable to validate email/i.test(m)) return new Error('That email address doesn’t look right.');
  if (/signups not allowed|signup.*disabled/i.test(m)) return new Error('New accounts are turned off for this Student Hub cloud.');
  // The database refuses the account inside the sign-up transaction; Supabase Auth reports that generically.
  if (/INVITATION_|database error saving new user/i.test(m)) return new Error(INVITE_REFUSED);
  if (/failed to fetch|network|fetch failed|ENOTFOUND|ECONNREFUSED|timeout/i.test(m)) return new Error('Can’t reach the Student Hub cloud. Check your internet connection.');
  return new Error(m || 'Something went wrong. Try again.');
}

export class Cloud {
  constructor(public sb: SupabaseClient, private redirectTo?: string) {}

  async session() {
    const { data } = await this.sb.auth.getSession();
    return data.session;
  }
  async user() {
    const s = await this.session();
    return s ? { id: s.user.id, email: s.user.email ?? '', confirmed: !!s.user.email_confirmed_at, name: String(s.user.user_metadata?.name ?? '').slice(0, 80) } : null;
  }
  async signUp(email: string, password: string, name?: string, invite?: string) {
    if (password.length < 10) throw new Error('Use at least 10 characters for your password.');
    if (!inviteLooksValid(invite ?? '')) throw new Error('Type the 16-character invitation code you were given.');
    // The code travels in the sign-up metadata; the database checks and consumes it, then removes it from the account.
    const data0: Record<string, string> = { invite_code: normaliseInvite(invite!) };
    if (name) data0.name = name.trim().slice(0, 80);
    const { data, error } = await this.sb.auth.signUp({ email, password, options: { emailRedirectTo: this.redirectTo, data: data0 } });
    if (error) throw friendlyAuthError(error);
    // With email confirmation on, Supabase answers an existing address with a user that has no identities (it does not reveal it).
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error('An account with this email already exists. Sign in instead, or use “Forgot password”.');
    return { needsConfirmation: !data.session };
  }
  /** Send the sign-up code again (Supabase enforces its own resend interval; the UI adds a 60-second cooldown). */
  async resendSignup(email: string) {
    const { error } = await this.sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: this.redirectTo } });
    if (error) throw friendlyAuthError(error);
  }
  async signIn(email: string, password: string) {
    const { error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw friendlyAuthError(error);
  }
  async signOut() {
    await this.sb.auth.signOut({ scope: 'local' });
  }
  async signOutEverywhere() {
    await this.sb.auth.signOut({ scope: 'global' });
  }
  async resetPassword(email: string) {
    const { error } = await this.sb.auth.resetPasswordForEmail(email, { redirectTo: this.redirectTo });
    if (error) throw friendlyAuthError(error);
  }
  /**
   * Finish a password reset with the 6-digit code from the email. A code (not only a link) is used because the
   * iPhone home-screen app, Safari and the Mac app keep separate storage, so a PKCE reset link opened elsewhere fails.
   */
  async completeReset(email: string, code: string, newPassword: string) {
    if (newPassword.length < 10) throw new Error('Use at least 10 characters for your password.');
    const token = code.replace(/\s/g, '');
    if (!/^\d{6,10}$/.test(token)) throw new Error('Type the code from the email (digits only).');
    const { error } = await this.sb.auth.verifyOtp({ email, token, type: 'recovery' });
    if (error) throw friendlyAuthError(error);
    const r = await this.sb.auth.updateUser({ password: newPassword });
    if (r.error) throw friendlyAuthError(r.error);
  }
  /** Confirm a new account with the code from the confirmation email (works on any device). */
  async confirmSignup(email: string, code: string) {
    const token = code.replace(/\s/g, '');
    if (!/^\d{6,10}$/.test(token)) throw new Error('Type the code from the email (digits only).');
    const { error } = await this.sb.auth.verifyOtp({ email, token, type: 'email' });
    if (error) throw friendlyAuthError(error);
  }
  async changePassword(newPassword: string) {
    if (newPassword.length < 10) throw new Error('Use at least 10 characters for your password.');
    const { error } = await this.sb.auth.updateUser({ password: newPassword });
    if (error) throw error;
  }
  async deleteAccount() {
    // Files first, through the Storage API (current Supabase projects refuse direct SQL deletes from storage tables).
    const uid = (await this.user())?.id;
    if (uid) {
      const bucket = this.sb.storage.from('attachments');
      const cleanFolder = async (folder: string): Promise<void> => {
        const files: string[] = [];
        const folders: string[] = [];
        let offset = 0;

        for (;;) {
          const { data, error } = await bucket.list(folder, {
            limit: 100,
            offset,
            sortBy: { column: 'name', order: 'asc' }
          });
          if (error) throw new Error(`Could not list your cloud files: ${error.message}`);

          const entries = data ?? [];
          for (const entry of entries) {
            const fullPath = `${folder}/${entry.name}`;
            if (entry.id) files.push(fullPath);
            else folders.push(fullPath);
          }

          if (entries.length < 100) break;
          offset += entries.length;
        }

        for (const subfolder of folders) {
          await cleanFolder(subfolder);
        }

        for (let i = 0; i < files.length; i += 100) {
          const rm = await bucket.remove(files.slice(i, i + 100));
          if (rm.error) throw new Error(`Could not delete your cloud files: ${rm.error.message}`);
        }
      };

      await cleanFolder(uid);
    }
    const { error } = await this.sb.rpc('delete_my_account');
    if (error) throw error;
    await this.sb.auth.signOut({ scope: 'local' });
  }
  async registerDevice(deviceId: string, name: string, platform: string, push?: { endpoint: string; p256dh: string; auth: string } | null) {
    const { error } = await this.sb.from('devices').upsert({ device_id: deviceId, name, platform, last_seen: new Date().toISOString(), ...(push ? { push_endpoint: push.endpoint, push_p256dh: push.p256dh, push_auth: push.auth } : {}) });
    if (error) throw error;
  }
  /** Community RPCs (the only ones the app calls by name besides sync and account functions). */
  async rpc(name: string, args: Record<string, unknown>) {
    const { data, error } = await this.sb.rpc(name, args);
    if (error) throw new Error(error.message);
    return data;
  }
  async devices() {
    const { data, error } = await this.sb.from('devices').select('device_id,name,platform,last_seen,receives_reminders,push_endpoint').order('last_seen', { ascending: false });
    if (error) throw error;
    return (data ?? []).map((d: any) => ({ ...d, push: !!d.push_endpoint, push_endpoint: undefined }));
  }
  async removeDevice(deviceId: string) {
    await this.sb.from('devices').delete().eq('device_id', deviceId);
  }
  /** Server-side reminders for Web Push (iPhone). Replaces this user's future unsent reminders. */
  async upsertPushReminders(rows: { key: string; fire_at: string; title: string; body: string; url: string }[]) {
    const now = new Date().toISOString();
    await this.sb.from('push_reminders').delete().is('sent_at', null).gt('fire_at', now);
    if (rows.length) {
      const { error } = await this.sb.from('push_reminders').upsert(rows.slice(0, 500), { onConflict: 'user_id,key', ignoreDuplicates: true });
      if (error) throw error;
    }
  }
  /** Approximate usage, for the free-tier panel. */
  async usage() {
    // 2.0.1 projects expose limits + totals; older projects (2.0.0 migration only) fall back to counting.
    const q = await this.sb.rpc('account_usage');
    if (!q.error && q.data) return q.data as { records: number; bytes: number; files: number; file_bytes: number; max_records: number; max_bytes: number; max_file_bytes: number };
    const { count } = await this.sb.from('sync_records').select('id', { count: 'exact', head: true });
    const files = await this.sb.storage.from('attachments').list((await this.user())?.id ?? '', { limit: 1000 });
    return { records: count ?? 0, files: files.data?.length ?? 0 };
  }

  transport(): SyncTransport {
    const sb = this.sb;
    const self = this;
    return {
      async userId() {
        return (await self.user())?.id ?? null;
      },
      async push(changes: Change[]): Promise<PushResult[]> {
        const { data, error } = await sb.rpc('sync_push', { changes });
        if (error) throw new Error(error.message);
        return data as PushResult[];
      },
      async pull(since: number, limit: number): Promise<RemoteRow[]> {
        const { data, error } = await sb.from('sync_records').select('tbl,id,data,deleted,rev,client_updated_at,device_id,schema_version').gt('rev', since).order('rev').limit(limit);
        if (error) throw new Error(error.message);
        return (data ?? []).map((r: any) => ({ ...r, rev: Number(r.rev) }));
      },
      async counts() {
        const { data, error } = await sb.rpc('sync_counts');
        if (error) throw new Error(error.message);
        return (data ?? {}) as Record<string, number>;
      },
      subscribe(onChange: () => void) {
        let timer: ReturnType<typeof setTimeout> | null = null;
        let channel: ReturnType<SupabaseClient['channel']> | null = null;
        void self.user().then((u) => {
          if (!u) return;
          channel = sb
            .channel('sync-' + u.id)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'sync_records', filter: `user_id=eq.${u.id}` }, () => {
              if (timer) clearTimeout(timer);
              timer = setTimeout(onChange, 800);
            })
            .subscribe();
        });
        return () => {
          if (timer) clearTimeout(timer);
          if (channel) void sb.removeChannel(channel);
        };
      },
      async uploadFile(path: string, bytes: Uint8Array, mime: string) {
        const { error } = await sb.storage.from('attachments').upload(path, bytes, { contentType: mime, upsert: true });
        if (error) throw new Error(error.message);
      },
      /** Names and sizes of the account's stored documents (Verify cloud copy). */
      async listFiles(prefix: string) {
        const out: { name: string; size: number }[] = [];
        for (let offset = 0; offset < 20000; offset += 1000) {
          const { data, error } = await sb.storage.from('attachments').list(prefix, { limit: 1000, offset });
          if (error) throw new Error(error.message);
          for (const f of data ?? []) if (f.id) out.push({ name: `${prefix}/${f.name}`, size: Number((f.metadata as any)?.size ?? 0) });
          if (!data || data.length < 1000) break;
        }
        return out;
      },
      async downloadFile(path: string) {
        const { data, error } = await sb.storage.from('attachments').download(path);
        if (error || !data) throw new Error(error?.message ?? 'Download failed');
        return new Uint8Array(await data.arrayBuffer());
      },
    };
  }
}
