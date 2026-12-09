import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { effectiveCloud } from '../shared/build-config';
import { Cloud } from '../shared/cloud';
// @ts-ignore plain ESM build helper
import { checkCloudConfig } from '../scripts/cloud-config.mjs';

const PROD = { mode: 'production' as const, supabaseUrl: 'https://abcdefghijkl.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', webAppUrl: 'https://example.github.io/hub/' };
const DEV = { mode: 'development' as const, supabaseUrl: '', publishableKey: '', webAppUrl: '' };

describe('built-in cloud vs. custom project', () => {
  it('the repository cloud configuration contains only valid public values', () => {
    const c = JSON.parse(fs.readFileSync(path.join(__dirname, '../cloud.config.json'), 'utf8'));
    expect(checkCloudConfig(c)).toEqual([]);
    expect(['development', 'production']).toContain(c.mode);
    if (c.mode === 'development') {
      expect(c.supabaseUrl).toBe('');
      expect(c.publishableKey).toBe('');
    } else {
      expect(c.supabaseUrl).toMatch(/^https:/);
      expect(c.publishableKey).not.toBe('');
    }
  });
  it('friends get the built-in project; 2.0.0 "bring your own" settings keep working as a custom project', () => {
    expect(effectiveCloud({ supabase_url: '', anon_key: '' }, PROD)).toEqual({ mode: 'builtin', url: PROD.supabaseUrl, anonKey: PROD.publishableKey });
    expect(effectiveCloud({ supabase_url: 'https://myown.supabase.co', anon_key: 'eyJxxxxxxxxxxxxxxxxxxxxxxxx' }, PROD).mode).toBe('custom');
    expect(effectiveCloud({ supabase_url: '', anon_key: '' }, DEV).mode).toBe('none');
  });
  it('build config accepts only public values and refuses secret keys', () => {
    expect(checkCloudConfig(PROD)).toEqual([]);
    expect(checkCloudConfig(DEV)).toEqual([]);
    expect(checkCloudConfig({ ...PROD, publishableKey: 'sb_secret_abcdefghijklmnopqrstu' }).join()).toMatch(/SECRET/);
    const jwt = (role: string) => 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.sig';
    expect(checkCloudConfig({ ...PROD, publishableKey: jwt('service_role') }).join()).toMatch(/SERVICE ROLE/);
    expect(checkCloudConfig({ ...PROD, publishableKey: jwt('anon') })).toEqual([]);
    expect(checkCloudConfig({ ...PROD, serviceRoleKey: 'x' }).join()).toMatch(/Unexpected field/);
    expect(checkCloudConfig({ ...PROD, supabaseUrl: 'http://evil.example' }).join()).toMatch(/supabaseUrl/);
  });
  it('configure-cloud refuses a secret key and writes nothing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-'));
    const script = path.join(__dirname, '../scripts/configure-cloud.mjs');
    expect(() => execFileSync('node', [script, '--url', PROD.supabaseUrl, '--key', 'sb_secret_abcdefghijklmnopqrstu'], { cwd: dir, stdio: 'pipe' })).toThrow();
    expect(fs.existsSync(path.join(dir, 'cloud.config.json'))).toBe(false);
    execFileSync('node', [script, '--url', PROD.supabaseUrl, '--key', PROD.publishableKey, '--web', PROD.webAppUrl], { cwd: dir, stdio: 'pipe' });
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'cloud.config.json'), 'utf8'))).toEqual(PROD);
  });
});

describe('password reset and confirmation by emailed code', () => {
  const fake = () => {
    const calls: any[] = [];
    const sb: any = { auth: {
      verifyOtp: async (o: any) => (calls.push(['verify', o]), o.token === '123456' ? { error: null } : { error: { message: 'Token has expired or is invalid' } }),
      updateUser: async (o: any) => (calls.push(['update', o]), { error: null }),
    } };
    return { c: new Cloud(sb), calls };
  };
  it('verifies the recovery code, then sets the new password', async () => {
    const { c, calls } = fake();
    await c.completeReset('ana@example.test', ' 123 456 ', 'a-long-new-password');
    expect(calls).toEqual([['verify', { email: 'ana@example.test', token: '123456', type: 'recovery' }], ['update', { password: 'a-long-new-password' }]]);
  });
  it('a wrong code or short password never changes the password', async () => {
    const { c, calls } = fake();
    await expect(c.completeReset('a@x.test', '999999', 'a-long-new-password')).rejects.toThrow(/wrong or has expired/);
    await expect(c.completeReset('a@x.test', '123456', 'short')).rejects.toThrow(/10 characters/);
    await expect(c.completeReset('a@x.test', 'abc', 'a-long-new-password')).rejects.toThrow(/digits/);
    expect(calls.filter((x) => x[0] === 'update')).toHaveLength(0);
  });
  it('confirms a new account with the code', async () => {
    const { c, calls } = fake();
    await c.confirmSignup('a@x.test', '123456');
    expect(calls[0][1].type).toBe('email');
  });
});

describe('2.0.0 build variables', () => {
  it('VITE_SUPABASE_* still produce a production build when cloud.config.json is in development mode', async () => {
    // @ts-ignore
    const { loadCloudConfig } = await import('../scripts/cloud-config.mjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-test-'));
    const configPath = path.join(dir, 'cloud.config.json');
    try {
      fs.writeFileSync(configPath, JSON.stringify(DEV));
      const env = { VITE_SUPABASE_URL: PROD.supabaseUrl, VITE_SUPABASE_ANON_KEY: PROD.publishableKey };
      expect(loadCloudConfig(configPath, env).mode).toBe('production');
      expect(() => loadCloudConfig(configPath, { ...env, VITE_SUPABASE_ANON_KEY: 'sb_secret_abcdefghijklmnopqrstu' })).toThrow(/SECRET/);
      expect(loadCloudConfig(configPath, {}).mode).toBe('development');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
