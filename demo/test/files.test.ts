import {
  buildPartnerCopy,
  checkLeak,
  generateCanaries,
  parseCsv,
  profileDataset,
  schemaOf,
  verifyReport,
  writeCsv,
  type Row,
} from '@leaktrace/core';
import { describe, expect, it } from 'vitest';
import {
  canariesIn,
  insuranceClaimsCsv,
  loanApplicantsCsv,
  mirrorLeak,
  sampleLeak,
  storeOrdersCsv,
} from '../src/files.js';

const master = loanApplicantsCsv();
const rows = parseCsv(master);
const profile = profileDataset(rows);

/** A fresh partner copy with new random canaries, as the API makes them. */
const copyOf = (data: Row[]) => {
  const p = profileDataset(data);
  return buildPartnerCopy(p, data, generateCanaries(p, data, { count: 5 }));
};
const copy = () => copyOf(rows);

const FILES = [
  { csv: loanApplicantsCsv, count: 450 },
  { csv: insuranceClaimsCsv, count: 180 },
  { csv: storeOrdersCsv, count: 220 },
];

describe('demo files', () => {
  it.each(FILES)('makes the same $count invented people every time', ({ csv, count }) => {
    const data = parseCsv(csv());
    expect(data).toHaveLength(count + 1);
    expect(csv()).toBe(csv());
    for (const [, phone, email] of data.slice(1)) {
      expect(phone).toMatch(/^07700 900\d{3}$/);
      expect(email).toMatch(/@example\.com$/);
    }
    for (const column of [0, 1, 2]) {
      expect(new Set(data.slice(1).map((r) => r[column])).size).toBe(count);
    }
  });

  it('puts nobody in two files', () => {
    const emails = FILES.flatMap(({ csv }) =>
      parseCsv(csv())
        .slice(1)
        .map((r) => r[2]),
    );
    expect(new Set(emails).size).toBe(emails.length);
  });

  it('reads every column as what it is', () => {
    const kinds = (csv: string) => profileDataset(parseCsv(csv)).columns.map((c) => c.kind);
    const person = ['name', 'phone', 'email'];
    expect(kinds(loanApplicantsCsv())).toEqual([
      ...person,
      ...['category', 'date', 'category', 'category', 'amount'],
    ]);
    expect(kinds(insuranceClaimsCsv())).toEqual([...person, 'id', 'category', 'date', 'amount']);
    expect(kinds(storeOrdersCsv())).toEqual([
      ...person,
      ...['category', 'id', 'date', 'category', 'amount'],
    ]);
  });

  it('finds exactly the canaries in a copy of any file', () => {
    for (const { csv } of FILES) {
      const c = copyOf(parseCsv(csv()));
      expect(canariesIn(c.csv, csv()).map(String).sort()).toEqual(c.canaries.map(String).sort());
    }
  });

  it('mixes nobody into the sample leak who looks like a canary', () => {
    const { csv } = copy();
    const mine = new Set(parseCsv(csv).map((r) => r[2]));
    const [email, , name, , purpose, city, employment] = parseCsv(sampleLeak(csv, master)).find(
      (r) => !mine.has(r[0]),
    )!;
    // A canary that happens to share a stranger's name, email, city, job and loan purpose. It is
    // the first one, which the leak drops, so nothing in the leak may look like it.
    const [first, last] = name!.split(' ').map((w) => w[0]! + w.slice(1).toLowerCase());
    const twin = [`${first} ${last}`, '07700 900000', email!, city!, '2026-01-02', employment!];
    const [header, ...body] = parseCsv(csv);
    const unlucky = writeCsv([header!, [...twin, purpose!, '1234'], ...body]);
    expect(canariesIn(unlucky, master)[0]).toContain(email);
    expect(parseCsv(sampleLeak(unlucky, master)).map((r) => r[0])).not.toContain(email);
  });

  it('traces both leaks to the right partner only, whatever canaries were drawn', () => {
    const columns = schemaOf(profile).map((c, i) => ({ ...c, header: rows[0]![i]! }));
    for (let i = 0; i < 12; i++) {
      const leaker = copy();
      const other = copy();
      const licenses = [
        { licenseId: 1, label: 'Collections Agency', canonical: leaker.canonical },
        { licenseId: 2, label: 'Credit Bureau', canonical: other.canonical },
      ];
      const trace = (csv: string) =>
        checkLeak({
          file: new TextEncoder().encode(csv),
          profile,
          masterRows: rows,
          licenses,
        }).matches.map((m) => [m.licenseId, m.matchedIndices]);
      const leak = sampleLeak(leaker.csv, master);
      const [[id, matched]] = trace(leak) as [[number, number[]]];
      expect(id).toBe(1);
      expect(matched).toHaveLength(4);
      expect(trace(leak)).toHaveLength(1);
      expect(trace(mirrorLeak(leaker.csv, master))).toMatchObject([[1, { length: 3 }]]);
      expect(leak).not.toContain('Full Name');
      expect(sampleLeak(leaker.csv, master)).toBe(leak);

      // The public check agrees with the report. The mirror lost columns, so it cannot run there.
      const reveal = { columns, salt: leaker.salt, digests: leaker.digests };
      expect(verifyReport({ file: leak, ...reveal }).found).toEqual(matched);
      expect(verifyReport({ file: mirrorLeak(leaker.csv, master), ...reveal })).toMatchObject({
        found: [],
        missingColumns: true,
      });
    }
  });
});
