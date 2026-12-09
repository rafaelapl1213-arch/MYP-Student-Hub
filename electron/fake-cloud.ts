import type { SyncTransport, Change, PushResult, RemoteRow } from '../shared/sync';
import { friendlyAuthError, inviteLooksValid, normaliseInvite, type Cloud } from '../shared/cloud';

/** The part of Cloud the app uses (everything except the raw Supabase client). */
export type CloudApi = Omit<Cloud, 'sb' | 'session'>;

/**
 * TEST-ONLY client for scripts/fake-cloud-server.mjs. Constructed only when MYP_TEST=1 and MYP_FAKE_CLOUD_URL points to
 * a loopback address (see main.ts), so a normal or packaged launch can never use it. It keeps its session token in the
 * same secure store the real client uses, so "stays signed in after restart" is exercised too.
 */
export class FakeCloud implements CloudApi {
  constructor(private base: string, private store: { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void> | void; remove(k: string): Promise<void> | void }) {
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error('Fake cloud must be on 127.0.0.1');
  }
  private async call<T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const token = await this.store.get('fake:token');
    let r: Response;
    try {
      r = await fetch(`${this.base}/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(args) });
    } catch (e) {
      throw friendlyAuthError(new Error('fetch failed'));
    }
    const j: any = await r.json();
    if (!r.ok) throw Object.assign(new Error(j.message), { status: r.status });
    return j.data as T;
  }
  private async auth(name: string, args: Record<string, unknown>) {
    try {
      const r = await this.call<{ token: string }>(name, args);
      await this.store.set('fake:token', r.token);
    } catch (e) {
      throw friendlyAuthError(e);
    }
  }
  async user() {
    if (!(await this.store.get('fake:token'))) return null;
    return this.call<{ id: string; email: string; confirmed: boolean; name: string } | null>('user').catch(() => null);
  }
  async signUp(email: string, password: string, name?: string, invite?: string) {
    if (password.length < 10) throw new Error('Use at least 10 characters for your password.');
    if (!inviteLooksValid(invite ?? '')) throw new Error('Type the 16-character invitation code you were given.');
    return this.call<{ needsConfirmation: boolean }>('signup', { email, password, name, invite: normaliseInvite(invite!) }).catch((e) => Promise.reject(friendlyAuthError(e)));
  }
  async resendSignup(email: string) {
    await this.call('resend', { email }).catch((e) => Promise.reject(friendlyAuthError(e)));
  }
  signIn(email: string, password: string) {
    return this.auth('signin', { email, password });
  }
  async signOut() {
    await this.call('signout', { scope: 'local' }).catch(() => {});
    await this.store.remove('fake:token');
  }
  async signOutEverywhere() {
    await this.call('signout', { scope: 'global' }).catch(() => {});
    await this.store.remove('fake:token');
  }
  async resetPassword(email: string) {
    await this.call('recover', { email }).catch((e) => Promise.reject(friendlyAuthError(e)));
  }
  async completeReset(email: string, code: string, newPassword: string) {
    if (newPassword.length < 10) throw new Error('Use at least 10 characters for your password.');
    await this.auth('verify', { email, code: code.replace(/\s/g, ''), type: 'recovery' });
    await this.changePassword(newPassword);
  }
  confirmSignup(email: string, code: string) {
    return this.auth('verify', { email, code: code.replace(/\s/g, ''), type: 'email' });
  }
  async changePassword(newPassword: string) {
    if (newPassword.length < 10) throw new Error('Use at least 10 characters for your password.');
    await this.call('password', { password: newPassword }).catch((e) => Promise.reject(friendlyAuthError(e)));
  }
  async deleteAccount() {
    await this.call('deleteAccount');
    await this.store.remove('fake:token');
  }
  rpc(name: string, args: Record<string, unknown>) {
    return this.call<any>('rpc', { name, args });
  }
  async registerDevice(deviceId: string, name: string, platform: string) {
    await this.call('registerDevice', { device_id: deviceId, name, platform });
  }
  devices() {
    return this.call<any[]>('devices');
  }
  async removeDevice(deviceId: string) {
    await this.call('removeDevice', { device_id: deviceId });
  }
  async upsertPushReminders() {}
  usage() {
    return this.call('usage');
  }
  transport(): SyncTransport {
    const self = this;
    return {
      async userId() {
        return (await self.user())?.id ?? null;
      },
      push: (changes: Change[]) => self.call<PushResult[]>('push', { changes }),
      pull: (since: number, limit: number) => self.call<RemoteRow[]>('pull', { since, limit }),
      counts: () => self.call<Record<string, number>>('counts'),
    };
  }
}
