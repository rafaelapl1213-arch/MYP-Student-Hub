import { describe, it, expect } from 'vitest';
import { zonedToUtc, toWall, addDays, diffDays, isoWeekKey, startOfWeek, relativeDay, addMinutesWall } from '../shared/dates';

describe('time zones', () => {
  it('converts wall time to UTC across zones', () => {
    expect(new Date(zonedToUtc('2026-06-15', '09:00', 'Europe/London')).toISOString()).toBe('2026-06-15T08:00:00.000Z');
    expect(new Date(zonedToUtc('2026-01-15', '09:00', 'Europe/London')).toISOString()).toBe('2026-01-15T09:00:00.000Z');
    expect(new Date(zonedToUtc('2026-01-15', '09:00', 'Asia/Kolkata')).toISOString()).toBe('2026-01-15T03:30:00.000Z');
    expect(new Date(zonedToUtc('2026-07-01', '18:30', 'America/Los_Angeles')).toISOString()).toBe('2026-07-02T01:30:00.000Z');
  });
  it('round-trips', () => {
    for (const tz of ['UTC', 'Europe/Madrid', 'Asia/Tokyo', 'America/New_York', 'Australia/Sydney']) {
      const t = zonedToUtc('2026-03-10', '16:45', tz);
      expect(toWall(t, tz)).toBe('2026-03-10T16:45');
    }
  });
  it('handles DST gaps and overlaps', () => {
    // 2026-03-08 02:30 does not exist in New York → resolves to a valid later instant
    const gap = zonedToUtc('2026-03-08', '02:30', 'America/New_York');
    expect(toWall(gap, 'America/New_York') >= '2026-03-08T03:00').toBe(true);
    // 2026-11-01 01:30 occurs twice → earlier (EDT) instant
    expect(new Date(zonedToUtc('2026-11-01', '01:30', 'America/New_York')).toISOString()).toBe('2026-11-01T05:30:00.000Z');
  });
});

describe('date arithmetic', () => {
  it('adds and diffs days across months/years/leap days', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(diffDays('2027-01-01', '2026-12-25')).toBe(7);
  });
  it('week helpers', () => {
    expect(startOfWeek('2026-11-26', true)).toBe('2026-11-23');
    expect(startOfWeek('2026-11-26', false)).toBe('2026-11-22');
    expect(isoWeekKey('2026-01-01')).toBe('2026-W01');
    expect(isoWeekKey('2027-01-01')).toBe('2026-W53');
  });
  it('relative labels', () => {
    expect(relativeDay('2026-11-27', '2026-11-26')).toBe('tomorrow');
    expect(relativeDay('2026-11-20', '2026-11-26')).toBe('6 days ago');
    expect(addMinutesWall('2026-11-26T23:30', 45)).toBe('2026-11-27T00:15');
  });
});
