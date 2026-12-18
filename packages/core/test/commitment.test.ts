import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  bytesEqual,
  canaryDigest,
  canonicalRow,
  commitCanaries,
  commitment,
  fromHex,
  newSalt,
  toHex,
  type SchemaColumn,
} from '../src/index.js';

interface Vector {
  name: string;
  salt: string;
  schema: SchemaColumn[];
  rows: string[][];
  canonical: string[];
  digests: string[];
  commitment: string;
}

const vectors = JSON.parse(
  readFileSync(new URL('../test-vectors/commitment.json', import.meta.url), 'utf8'),
) as { scheme: string; cases: Vector[] };

/** Independent implementation with Node's own crypto, to cross-check the library. */
function nodeSha256(...parts: Buffer[]): string {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
}

describe('shared commitment vectors', () => {
  it('has cases', () => {
    expect(vectors.scheme).toBe('leaktrace-commitment-v1');
    expect(vectors.cases.length).toBeGreaterThan(0);
  });

  for (const v of vectors.cases) {
    it(`matches the library: ${v.name}`, () => {
      const canonical = v.rows.map((row) => canonicalRow(v.schema, row));
      expect(canonical).toEqual(v.canonical);
      const result = commitCanaries(fromHex(v.salt), canonical);
      expect(result.digests.map(toHex)).toEqual(v.digests);
      expect(toHex(result.commitment)).toBe(v.commitment);
    });

    it(`matches node:crypto: ${v.name}`, () => {
      const salt = Buffer.from(v.salt, 'hex');
      const digests = v.canonical.map((row) => nodeSha256(salt, Buffer.from(row, 'utf8')));
      expect(digests).toEqual(v.digests);
      const digestBytes = digests.map((d) => Buffer.from(d, 'hex'));
      expect(nodeSha256(salt, ...digestBytes)).toBe(v.commitment);
    });
  }
});

describe('commitment', () => {
  const salt = new Uint8Array(32).fill(7);
  const digests = ['a', 'b', 'c'].map((row) => canaryDigest(salt, row));

  it('changes with the salt, the digests and their order', () => {
    const base = commitment(salt, digests);
    expect(bytesEqual(base, commitment(new Uint8Array(32).fill(8), digests))).toBe(false);
    expect(bytesEqual(base, commitment(salt, digests.slice(0, 2)))).toBe(false);
    expect(bytesEqual(base, commitment(salt, [...digests].reverse()))).toBe(false);
  });

  it('rejects bad inputs', () => {
    expect(() => commitment(new Uint8Array(31), digests)).toThrow(/salt/);
    expect(() => commitment(salt, [])).toThrow(/1 to 16/);
    expect(() => commitment(salt, Array(17).fill(digests[0]))).toThrow(/1 to 16/);
    expect(() => commitment(salt, [new Uint8Array(5)])).toThrow(/digest 0/);
    expect(() => canaryDigest(salt, '')).toThrow(/empty/);
    expect(() => commitCanaries(salt, ['x', 'x'])).toThrow(/distinct/);
  });

  it('makes fresh random salts', () => {
    const a = newSalt();
    expect(a.length).toBe(32);
    expect(bytesEqual(a, newSalt())).toBe(false);
  });

  it('round-trips hex', () => {
    const bytes = Uint8Array.from([0, 1, 171, 255]);
    expect(toHex(bytes)).toBe('0001abff');
    expect(bytesEqual(fromHex('0001ABFF'), bytes)).toBe(true);
    expect(() => fromHex('abc')).toThrow(/hex/);
  });
});
