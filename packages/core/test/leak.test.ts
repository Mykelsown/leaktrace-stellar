/**
 * Robustness: Courier Co's copy leaks after each transformation a leaker might apply
 * (HANDOFF 4.4), alone and combined. The check must still name Courier Co, and nobody else.
 */
import { describe, expect, it } from 'vitest';
import { checkLeak, randomInt, seededRandom, shuffle, writeCsv, type Row } from '../src/index.js';
import { issueLicenses } from './fixtures/licenses.js';

const { master, profile, copies, licenses } = issueLicenses();
const courier = copies[0]!;
const [HEADER, ...DATA] = courier.rows as [Row, ...Row[]];

// Column positions in the customer file.
const NAME = 0;
const PHONE = 1;
const EMAIL = 2;
const DATE = 3;
const PLAN = 4;
const SPEND = 5;
const ID = 6;
const CITY = 7;

type Leak = { header?: Row; rows: Row[] };
const original = (): Leak => ({ header: [...HEADER], rows: DATA.map((r) => [...r]) });

function toCsv(leak: Leak, delimiter: ',' | ';' | '\t' = ','): string {
  return writeCsv(leak.header ? [leak.header, ...leak.rows] : leak.rows, delimiter);
}

function check(leak: Leak, delimiter: ',' | ';' | '\t' = ',') {
  return checkLeak({ file: toCsv(leak, delimiter), profile, masterRows: master, licenses });
}

/** Asserts the leak is pinned on Courier Co alone with at least `min` canaries. */
function expectCourier(leak: Leak, min = 5, delimiter: ',' | ';' | '\t' = ',') {
  const result = check(leak, delimiter);
  expect(result.matches.map((m) => m.label)).toEqual(['Courier Co']);
  expect(result.matches[0]!.matchedIndices.length).toBeGreaterThanOrEqual(min);
  return result.matches[0]!;
}

// ------------------------------------------------------------------ transformations

const rename =
  (headers: string[]) =>
  (l: Leak): Leak => ({ ...l, header: headers });

const reorder =
  (order: number[]) =>
  (l: Leak): Leak => ({
    ...(l.header ? { header: order.map((i) => l.header![i]!) } : {}),
    rows: l.rows.map((r) => order.map((i) => r[i]!)),
  });

const dropHeader = (l: Leak): Leak => ({ rows: l.rows });

const mapColumn =
  (col: number, f: (v: string) => string) =>
  (l: Leak): Leak => ({
    ...l,
    rows: l.rows.map((r) => r.map((v, i) => (i === col ? f(v) : v))),
  });

const localPhone = mapColumn(PHONE, (v) => v.replace('+234 ', '0').replace(/ /g, '-'));
const bracketPhone = mapColumn(PHONE, (v) => {
  const d = v.replace(/\D/g, '').slice(-10);
  return `(0${d.slice(0, 3)}) ${d.slice(3, 6)} ${d.slice(6)}`;
});
const isoDate = mapColumn(DATE, (v) => {
  const [d, m, y] = v.split('/');
  return `${y}-${m}-${d}`;
});
const monthFirstDate = mapColumn(DATE, (v) => {
  const [d, m, y] = v.split('/');
  return `${m}/${d}/${y}`;
});
const plainAmount = mapColumn(SPEND, (v) => v.replace(/[₦,]/g, ''));
const shout = (l: Leak): Leak => ({ ...l, rows: l.rows.map((r) => r.map((v) => v.toUpperCase())) });
const padSpaces = (l: Leak): Leak => ({
  ...l,
  rows: l.rows.map((r) => r.map((v) => `  ${v.replace(/ /g, '   ')} `)),
});

const dropRows =
  (share: number, seed: number) =>
  (l: Leak): Leak => {
    const rng = seededRandom(seed);
    return { ...l, rows: l.rows.filter(() => rng.next() >= share) };
  };

const keepColumns = (cols: number[]) => reorder(cols);

/** Rows from an unrelated dataset, padded to the same width, shuffled in. */
const mixIn =
  (count: number, seed: number) =>
  (l: Leak): Leak => {
    const rng = seededRandom(seed);
    const width = l.rows[0]?.length ?? HEADER.length;
    const noise: Row[] = Array.from({ length: count }, (_, i) =>
      Array.from({ length: width }, (_, c) =>
        c === 0 ? `Order ${i}` : `${randomInt(rng, 1000, 9999)}-${String.fromCharCode(65 + c)}`,
      ),
    );
    return { ...l, rows: shuffle(rng, [...l.rows, ...noise]) };
  };

const addColumn = (l: Leak): Leak => ({
  ...(l.header ? { header: [...l.header, 'Notes'] } : {}),
  rows: l.rows.map((r, i) => [...r, `ticket ${i} closed`]),
});

const pipe =
  (...steps: ((l: Leak) => Leak)[]) =>
  (l: Leak) =>
    steps.reduce((acc, step) => step(acc), l);

/** Canary indices that survive a row filter, to know what to expect. */
function surviving(leak: Leak): number {
  const canaries = new Set(courier.canaries.map((r) => r.join('\u0000')));
  return leak.rows.filter((r) => canaries.has(r.join('\u0000'))).length;
}

// ------------------------------------------------------------------ tests

describe('leak check survives', () => {
  it('an untouched copy', () => {
    expect(expectCourier(original()).confidenceBps).toBeGreaterThanOrEqual(9990);
  });

  it('renamed columns', () => {
    expectCourier(
      rename([
        'Customer',
        'Contact Number',
        'E-mail address',
        'Signup',
        'Tier',
        'Spend',
        'Ref',
        'Town',
      ])(original()),
    );
  });

  it('translated columns (Spanish)', () => {
    expectCourier(
      rename([
        'Nombre',
        'Teléfono',
        'Correo',
        'Fecha de alta',
        'Nivel',
        'Monto',
        'Código',
        'Ciudad',
      ])(original()),
    );
  });

  it('abbreviated columns', () => {
    expectCourier(rename(['nm', 'tel', 'eml', 'dt', 'pln', 'amt', 'id', 'cty'])(original()));
  });

  it('meaningless column names', () => {
    expectCourier(rename(['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'])(original()));
  });

  it('reordered columns', () => {
    expectCourier(reorder([6, 2, 0, 7, 5, 1, 4, 3])(original()));
  });

  it('no header row', () => {
    expectCourier(dropHeader(original()));
  });

  it('reformatted phone numbers', () => {
    expectCourier(localPhone(original()));
    expectCourier(bracketPhone(original()));
  });

  it('reformatted dates, including month-first', () => {
    expectCourier(isoDate(original()));
    expectCourier(monthFirstDate(dropHeader(original())));
  });

  it('reformatted amounts, case and spacing', () => {
    expectCourier(plainAmount(original()));
    expectCourier(shout(original()));
    expectCourier(padSpaces(original()));
  });

  it('dropped rows', () => {
    const leak = dropRows(0.3, 5)(original());
    const left = surviving(leak);
    expect(left).toBeGreaterThan(0);
    expect(expectCourier(leak, left).matchedIndices).toHaveLength(left);
  });

  it('dropped columns, down to identifying ones', () => {
    expectCourier(keepColumns([NAME, EMAIL, PHONE])(original()));
    expectCourier(keepColumns([EMAIL, PLAN])(original()));
    expectCourier(keepColumns([ID, CITY, SPEND])(original()));
  });

  it('mixed-in data and an extra column', () => {
    expectCourier(pipe(mixIn(200, 9), addColumn)(original()));
  });

  it('other delimiters', () => {
    expectCourier(original(), 5, ';');
    expectCourier(dropHeader(original()), 5, '\t');
  });

  it('everything at once: the demo leak', () => {
    const leak = pipe(
      reorder([2, 0, 1, 6, 3, 5, 4, 7]),
      dropHeader,
      localPhone,
      mapColumn(4, (v) => {
        const [d, m, y] = v.split('/');
        return `${y}-${m}-${d}`;
      }),
      dropRows(0.3, 11),
      mixIn(80, 4),
      addColumn,
    )(original());
    // 30% of rows are dropped, so some canaries may be gone; three or more must remain found.
    const match = expectCourier(leak, 3);
    expect(match.confidenceBps).toBeGreaterThanOrEqual(9900);
  });
});

describe('leak check does not blame the wrong partner', () => {
  it('for the master file in any shape', () => {
    const clean: Leak = { header: [...HEADER], rows: master.slice(1).map((r) => [...r]) };
    for (const leak of [
      clean,
      dropHeader(clean),
      localPhone(clean),
      reorder([7, 6, 5, 4, 3, 2, 1, 0])(clean),
    ]) {
      expect(check(leak).matches).toEqual([]);
    }
  });

  it('for real people who share a canary name and email address', () => {
    // Other customers' rows, each given a canary's name and email: a coincidence, not a leak.
    const rows = courier.canaries.map((canary, i) => {
      const row = [...master[i + 1]!];
      row[NAME] = canary[NAME]!;
      row[EMAIL] = canary[EMAIL]!;
      return row;
    });
    expect(
      check({ header: [...HEADER], rows: [...rows, ...master.slice(10, 60)] }).matches,
    ).toEqual([]);
  });

  it('for a list of names alone, even one holding every canary name', () => {
    const names = [...courier.canaries, ...master.slice(1, 100)].map((r) => [r[NAME]!]);
    expect(check({ header: ['Name'], rows: names }).matches).toEqual([]);
  });

  it('for names and cities alone', () => {
    const rows = [...courier.canaries, ...master.slice(1, 100)].map((r) => [r[NAME]!, r[CITY]!]);
    expect(check({ header: ['Name', 'City'], rows }).matches).toEqual([]);
  });

  it('for a single weak find, while two weak finds do count', () => {
    const isCanary = (r: Row) =>
      courier.canaries.some((c) => c.join('\u0000') === r.join('\u0000'));
    const withCanaries = (n: number): Leak => {
      const real = DATA.filter((r) => !isCanary(r));
      return keepColumns([EMAIL, PLAN])({
        header: [...HEADER],
        rows: [...real, ...courier.canaries.slice(0, n)],
      });
    };
    expect(check(withCanaries(1)).matches).toEqual([]);
    const two = check(withCanaries(2)).matches;
    expect(two.map((m) => [m.label, m.matchedIndices.length])).toEqual([['Courier Co', 2]]);
    expect(two[0]!.found.every((f) => !f.strong)).toBe(true);
  });

  it('for unrelated data', () => {
    expect(check(mixIn(300, 2)({ rows: [] })).matches).toEqual([]);
  });

  it('for each other partner', () => {
    copies.slice(1).forEach((copy, i) => {
      const result = checkLeak({ file: copy.csv, profile, masterRows: master, licenses });
      expect(result.matches.map((m) => m.licenseId)).toEqual([i + 2]);
    });
  });
});
