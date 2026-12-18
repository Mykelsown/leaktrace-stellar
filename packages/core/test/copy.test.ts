import { describe, expect, it } from 'vitest';
import {
  buildPartnerCopy,
  bytesEqual,
  canonicalRow,
  commitCanaries,
  fileHash,
  generateCanaries,
  parseCsv,
  profileDataset,
  schemaOf,
  seededRandom,
} from '../src/index.js';
import { customers } from './fixtures/customers.js';

const rows = customers(200);
const profile = profileDataset(rows);
const canaries = generateCanaries(profile, rows, { rng: seededRandom(3) });

describe('buildPartnerCopy', () => {
  const copy = buildPartnerCopy(profile, rows, canaries, { rng: seededRandom(4) });

  it('keeps every master row in order and adds the canaries', () => {
    expect(copy.rows[0]).toEqual(rows[0]);
    expect(copy.rows).toHaveLength(rows.length + canaries.length);
    const withoutCanaries = copy.rows.slice(1).filter((_, i) => !copy.positions.includes(i));
    expect(withoutCanaries).toEqual(rows.slice(1));
  });

  it('records where each canary went', () => {
    canaries.forEach((canary, i) => expect(copy.rows[copy.positions[i]! + 1]).toEqual(canary));
    expect(new Set(copy.positions).size).toBe(canaries.length);
  });

  it('hashes the exact CSV it produces', () => {
    expect(parseCsv(copy.csv)).toEqual(copy.rows);
    expect(bytesEqual(copy.copyHash, fileHash(new TextEncoder().encode(copy.csv)))).toBe(true);
  });

  it('commits to the canonical canaries with its salt', () => {
    const canonical = canaries.map((r) => canonicalRow(schemaOf(profile), r));
    expect(copy.canonical).toEqual(canonical);
    const expected = commitCanaries(copy.salt, canonical);
    expect(bytesEqual(copy.commitment, expected.commitment)).toBe(true);
    expect(copy.digests).toHaveLength(5);
  });

  it('gives every copy its own salt, hash and commitment', () => {
    const other = buildPartnerCopy(profile, rows, canaries);
    expect(bytesEqual(other.salt, copy.salt)).toBe(false);
    expect(bytesEqual(other.commitment, copy.commitment)).toBe(false);
  });

  it('uses the salt it is given', () => {
    const salt = new Uint8Array(32).fill(9);
    expect(buildPartnerCopy(profile, rows, canaries, { salt }).salt).toBe(salt);
  });

  it('rejects a copy without canaries or header', () => {
    expect(() => buildPartnerCopy(profile, rows, [])).toThrow(/at least one canary/);
    expect(() => buildPartnerCopy(profile, [], canaries)).toThrow(/header/);
  });
});
