import {
  buildPartnerCopy,
  checkLeak,
  generateCanaries,
  parseCsv,
  profileDataset,
  toHex,
  fileHash,
} from '@leaktrace/core';
import { describe, expect, it } from 'vitest';
import { canariesIn, customersCsv, mirrorLeak, sampleLeak } from '../src/files.js';

const master = customersCsv();
const rows = parseCsv(master);
const profile = profileDataset(rows);

/** A fresh partner copy with new random canaries, as the API makes them. */
const copy = () => buildPartnerCopy(profile, rows, generateCanaries(profile, rows, { count: 5 }));

describe('demo files', () => {
  it('makes the same 500 invented customers every time', () => {
    expect(rows).toHaveLength(501);
    expect(customersCsv()).toBe(master);
    for (const [, phone, email] of rows.slice(1)) {
      expect(phone).toMatch(/^07700 900\d{3}$/);
      expect(email).toMatch(/@example\.com$/);
    }
    for (const column of [0, 1, 2]) {
      expect(new Set(rows.slice(1).map((r) => r[column])).size).toBe(500);
    }
  });

  it('finds exactly the canaries in a copy', () => {
    const c = copy();
    expect(canariesIn(c.csv, master).map(String).sort()).toEqual(c.canaries.map(String).sort());
  });

  it('traces both leaks to the right partner only, whatever canaries were drawn', () => {
    for (let i = 0; i < 12; i++) {
      const courier = copy();
      const other = copy();
      const licenses = [
        { licenseId: 1, label: 'Courier Co', canonical: courier.canonical },
        { licenseId: 2, label: 'Credit Bureau', canonical: other.canonical },
      ];
      const trace = (csv: string) =>
        checkLeak({
          file: new TextEncoder().encode(csv),
          profile,
          masterRows: rows,
          licenses,
        }).matches.map((m) => [m.licenseId, m.found.length]);
      const leak = sampleLeak(courier.csv, master);
      expect(trace(leak)).toEqual([[1, 4]]);
      expect(trace(mirrorLeak(courier.csv, master))).toEqual([[1, 3]]);
      expect(leak).not.toContain('Full Name');
      expect(toHex(fileHash(new TextEncoder().encode(sampleLeak(courier.csv, master))))).toBe(
        toHex(fileHash(new TextEncoder().encode(leak))),
      );
    }
  });
});
