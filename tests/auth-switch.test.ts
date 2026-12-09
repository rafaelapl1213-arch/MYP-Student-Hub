import { describe, it, expect } from 'vitest';
import { loadSql } from '../electron/db';
import { AppDatabase } from '../shared/db-core';
import { SYNCED_SETTINGS } from '../shared/sync';
import { friendlyAuthError } from '../shared/cloud';
import { passwordProblem } from '../src/pages/Welcome';

describe('2.2.1 account switching keeps students apart', () => {
  it('removes the previous student’s records and personal settings, keeps this device’s preferences and id, queues nothing', async () => {
    const db = await AppDatabase.fromBytes(await loadSql(), null, { save: () => {} });
    db.setMeta('device_id', 'mac-123');
    db.setSettings({ onboarded: true, profile: { name: 'Ana', school: 'ISA', goals: 'private goal' }, appearance: { theme: 'dark' }, sync: { enabled: true, linked_user_id: 'ana', linked_email: 'ana@x' } });
    db.create('subjects', { name: 'Maths' });
    db.create('notes', { title: 'Ana diary' });
    db.resetForAccountSwitch({ id: 'ben', email: 'ben@x' }, SYNCED_SETTINGS);
    const s = db.getSettings();
    expect(db.counts().subjects).toBe(0);
    expect(db.counts().notes).toBe(0);
    expect(s.profile.name).toBe('');
    expect(s.profile.goals).toBe('');
    expect(s.onboarded).toBe(false);
    expect(s.appearance.theme).toBe('dark');
    expect(s.sync).toMatchObject({ enabled: true, linked_user_id: 'ben', linked_email: 'ben@x' });
    expect(db.getMeta('device_id')).toBe('mac-123');
    expect(db.getMeta('linked_user_id')).toBe('ben');
    expect(db.outboxCount()).toBe(0);
  });
});

describe('2.2.1 sign-in messages', () => {
  it('maps Supabase Auth errors to actionable text without leaking details', () => {
    expect(friendlyAuthError({ message: 'Invalid login credentials' }).message).toBe('Wrong email or password.');
    expect(friendlyAuthError({ message: 'email rate limit exceeded', status: 429 }).message).toMatch(/Too many attempts/);
    expect(friendlyAuthError({ message: 'For security purposes, you can only request this after 52 seconds.', status: 429 }).message).toMatch(/Too many/);
    expect(friendlyAuthError({ message: 'User already registered' }).message).toMatch(/already exists/);
    expect(friendlyAuthError({ message: 'Email not confirmed' }).message).toMatch(/6-digit code/);
    expect(friendlyAuthError({ message: 'Token has expired or is invalid' }).message).toMatch(/wrong or has expired/);
    expect(friendlyAuthError(new TypeError('Failed to fetch')).message).toMatch(/internet/);
  });
  it('checks passwords before anything is sent', () => {
    expect(passwordProblem('short')).toMatch(/10/);
    expect(passwordProblem('long enough 1', 'different')).toMatch(/match/);
    expect(passwordProblem('long enough 1', 'long enough 1')).toBeNull();
  });
});
