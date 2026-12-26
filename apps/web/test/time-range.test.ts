import { describe, expect, it } from 'vitest';
import { rangeFrom, startOf } from '../src/lib/time-range';

const at = (iso: string) => Date.parse(iso);
const start = (key: Parameters<typeof startOf>[0], now: string) =>
  new Date(startOf(key, at(now))).toISOString();

describe('time ranges', () => {
  it('start the right time ago', () => {
    const now = '2026-12-26T14:30:00.000Z';
    expect(start('day', now)).toBe('2026-12-25T14:30:00.000Z');
    expect(start('week', now)).toBe('2026-12-19T14:30:00.000Z');
    expect(start('month', now)).toBe('2026-11-26T14:30:00.000Z');
    expect(start('3-months', now)).toBe('2026-09-26T14:30:00.000Z');
    expect(startOf('all', at(now))).toBe(0);
  });

  it('go back to the last day of a shorter month, and across a new year', () => {
    expect(start('month', '2026-12-31T08:00:00.000Z')).toBe('2026-11-30T08:00:00.000Z');
    expect(start('3-months', '2027-05-31T08:00:00.000Z')).toBe('2027-02-28T08:00:00.000Z');
    expect(start('3-months', '2027-01-15T08:00:00.000Z')).toBe('2026-10-15T08:00:00.000Z');
  });

  it('are read from the address, and are all time when it names none', () => {
    expect(rangeFrom('?past=3-months')).toBe('3-months');
    expect(rangeFrom('')).toBe('all');
    expect(rangeFrom('?past=forever')).toBe('all');
  });
});
