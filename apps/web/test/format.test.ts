import { describe, expect, it } from 'vitest';
import {
  byteLength,
  formatBytes,
  formatTime,
  percent,
  plural,
  shortAddress,
  shortHash,
} from '../src/lib/format';

describe('format', () => {
  it('shortens addresses and hashes', () => {
    expect(shortAddress('GCTBHTEFKLKXXIIVZ5DGJAILS6MVMIOUSYTRZI373ND6WFB5JED6HIBZ')).toBe(
      'GCTB...HIBZ',
    );
    expect(shortAddress('GABC')).toBe('GABC');
    expect(shortHash('ab'.repeat(32))).toBe('abababab...ababab');
  });

  it('shows basis points as a percentage', () => {
    expect(percent(10_000)).toBe('100%');
    expect(percent(9234)).toBe('92.3%');
    expect(percent(0)).toBe('0%');
    expect(percent(5)).toBe('0.1%');
  });

  it('shows Unix seconds in UTC, from numbers and ledger bigints', () => {
    expect(formatTime(1_766_000_000)).toBe('17 Dec 2025, 19:33 UTC');
    expect(formatTime(1_766_000_000n)).toBe('17 Dec 2025, 19:33 UTC');
  });

  it('counts bytes the way the contract does', () => {
    expect(byteLength('Café')).toBe(5);
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(plural(1, 'row')).toBe('1 row');
    expect(plural(2, 'canary', 'canaries')).toBe('2 canaries');
  });
});

describe('bytesHex', () => {
  it('hexes plain Uint8Arrays as the browser SDK returns them', async () => {
    const { bytesHex } = await import('../src/lib/chain');
    expect(bytesHex(new Uint8Array([0, 15, 255]))).toBe('000fff');
  });
});
