import { describe, expect, it } from 'vitest';
import {
  CanaryError,
  generateCanaries,
  identifyingKeys,
  indexRows,
  profileDataset,
  seededRandom,
  shapeOf,
  validateCanary,
  type CanaryIndex,
  type Row,
} from '../src/index.js';
import { customers } from './fixtures/customers.js';

const rows = customers(300);
const body = rows.slice(1);
const profile = profileDataset(rows);
const master = indexRows(profile, body);
const col = (header: string) => profile.columns.findIndex((c) => c.header === header);

describe('generateCanaries', () => {
  const canaries = generateCanaries(profile, rows, { rng: seededRandom(11) });

  it('makes five valid canaries by default', () => {
    expect(canaries).toHaveLength(5);
    for (const row of canaries) expect(validateCanary(profile, row, master)).toEqual([]);
  });

  it('follows the dataset style', () => {
    for (const row of canaries) {
      expect(shapeOf(row[col('Phone')]!)).toBe('+999 999 999 9999');
      expect(row[col('Phone')]).toMatch(/^\+234 /);
      expect(row[col('Date Joined')]).toMatch(/^\d{2}\/\d{2}\/20(19|2[0-5])$/);
      expect(row[col('Monthly Spend')]).toMatch(/^₦\d{1,2},\d{3}\.\d{2}$/);
      expect(row[col('Customer ID')]).toMatch(/^CUS-\d{6}$/);
      expect(['Bronze', 'Silver', 'Gold', 'Platinum']).toContain(row[col('Plan')]);
      expect(row[col('Full Name')]).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    }
  });

  it('builds each email from the canary name', () => {
    for (const row of canaries) {
      const [first, last] = row[col('Full Name')]!.toLowerCase().split(' ');
      const local = row[col('Email')]!.split('@')[0]!;
      expect(local.includes(last!) || local.includes(first!)).toBe(true);
    }
  });

  it('never reuses an identifying value of a real row', () => {
    for (const row of canaries) {
      for (const key of identifyingKeys(profile, row)) expect(master.keys.has(key)).toBe(false);
    }
  });

  it('never reuses identifying values across licenses', () => {
    const issued: CanaryIndex = indexRows(profile, canaries);
    const second = generateCanaries(profile, rows, { rng: seededRandom(12), issued });
    const firstKeys = new Set(canaries.flatMap((r) => identifyingKeys(profile, r)));
    for (const row of second) {
      for (const key of identifyingKeys(profile, row)) expect(firstKeys.has(key)).toBe(false);
    }
  });

  it('is unpredictable by default', () => {
    const a = generateCanaries(profile, rows, { count: 2 });
    const b = generateCanaries(profile, rows, { count: 2 });
    expect(a).not.toEqual(b);
  });

  it('is repeatable with a seed', () => {
    expect(generateCanaries(profile, rows, { rng: seededRandom(11) })).toEqual(canaries);
  });

  it('gives up clearly when the dataset has too little variety', () => {
    const tiny: Row[] = [
      ['Name', 'Plan'],
      ['Ada Obi', 'Gold'],
      ['Ada Obi', 'Gold'],
    ];
    expect(() =>
      generateCanaries(profileDataset(tiny), tiny, { rng: seededRandom(1), maxAttempts: 20 }),
    ).toThrow(CanaryError);
  });
});

describe('generateCanaries with dense sequential ids', () => {
  /** Every row numbered in order with no gaps, as many real exports are. */
  const dense = (width: number, start: number, n: number): Row[] => [
    rows[0]!,
    ...body.slice(0, n).map((row, i) => {
      const copy = [...row];
      copy[col('Customer ID')] = `CUS-${String(start + i).padStart(width, '0')}`;
      return copy;
    }),
  ];

  it('picks unused ids just outside the range, in the same format', () => {
    const file = dense(6, 10000, 60);
    const p = profileDataset(file);
    const used = new Set(file.slice(1).map((r) => r[col('Customer ID')]));
    for (const row of generateCanaries(p, file, { rng: seededRandom(5) })) {
      const id = row[col('Customer ID')]!;
      expect(id).toMatch(/^CUS-\d{6}$/);
      expect(used.has(id)).toBe(false);
      const n = Number(id.slice(4));
      expect(n).toBeGreaterThanOrEqual(10000 - 50);
      expect(n).toBeLessThanOrEqual(10059 + 50);
    }
  });

  it('has room for many licenses on a small file', () => {
    const file = dense(6, 10000, 60);
    const p = profileDataset(file);
    const issued: CanaryIndex = { rows: new Set(), keys: new Set() };
    for (let i = 0; i < 10; i++) {
      const canaries = generateCanaries(p, file, { rng: seededRandom(100 + i), issued });
      const index = indexRows(p, canaries);
      index.rows.forEach((r) => issued.rows.add(r));
      index.keys.forEach((k) => issued.keys.add(k));
    }
    expect(issued.rows.size).toBe(50);
  });

  it('reaches below the range when the digits are used up', () => {
    const file = dense(2, 40, 60);
    const p = profileDataset(file);
    for (const row of generateCanaries(p, file, { rng: seededRandom(6) })) {
      const n = Number(row[col('Customer ID')]!.slice(4));
      expect(n).toBeGreaterThanOrEqual(40 - 50);
      expect(n).toBeLessThan(40);
    }
  });
});

describe('validateCanary', () => {
  const good = generateCanaries(profile, rows, { count: 1, rng: seededRandom(5) })[0]!;
  const withValue = (header: string, value: string) => {
    const row = [...good];
    row[col(header)] = value;
    return row;
  };

  it('rejects a copy of a real row', () => {
    const problems = validateCanary(profile, body[0]!, master);
    expect(problems).toContain('same as an existing row');
    expect(problems).toContain('Phone: value already used');
  });

  it('rejects a canary that reuses one real identifying value', () => {
    expect(validateCanary(profile, withValue('Email', body[3]![col('Email')]!), master)).toEqual([
      'Email: value already used',
    ]);
  });

  it('rejects values in the wrong format, range or category', () => {
    expect(validateCanary(profile, withValue('Phone', '0803-555-0142'), master)).toEqual([
      'Phone: format differs from the dataset',
    ]);
    expect(validateCanary(profile, withValue('Date Joined', '01/01/2031'), master)).toEqual([
      "Date Joined: outside the dataset's date range",
    ]);
    expect(validateCanary(profile, withValue('Monthly Spend', '₦999,999.00'), master)).toEqual([
      "Monthly Spend: outside the dataset's value range",
    ]);
    expect(validateCanary(profile, withValue('Plan', 'Diamond'), master)).toEqual([
      "Plan: not one of the dataset's categories",
    ]);
    expect(validateCanary(profile, withValue('Email', 'not-an-email'), master)).toEqual([
      'Email: not a valid email',
    ]);
    expect(validateCanary(profile, withValue('City', ' '), master)).toEqual(['City: empty']);
    expect(validateCanary(profile, good.slice(1), master)[0]).toMatch(/8 columns/);
  });
});
