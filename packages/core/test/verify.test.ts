import { describe, expect, it } from 'vitest';
import { schemaOf, shuffle, seededRandom, verifyReport, writeCsv, type Row } from '../src/index.js';
import { issueLicenses } from './fixtures/licenses.js';

const { profile, copies } = issueLicenses();
const courier = copies[0]!;
const bureau = copies[1]!;
const [HEADER, ...DATA] = courier.rows as [Row, ...Row[]];

// What the API publishes for a reported license: names, kinds and date reading only.
const columns = schemaOf(profile).map((c, i) => ({ ...c, header: profile.columns[i]!.header }));
const verify = (rows: readonly Row[], of = courier, delimiter: ',' | ';' = ',') =>
  verifyReport({
    file: writeCsv(rows, delimiter),
    columns,
    salt: of.salt,
    digests: of.digests,
  });

const ALL = [0, 1, 2, 3, 4];
const PHONE = 1;
const DATE = 3;
const canaryKeys = new Set(courier.canaries.map((c) => c.join('|')));

describe('verifying a report from the public reveal', () => {
  it("finds every digest in the partner's own copy, and none of another partner's", () => {
    expect(verify([HEADER, ...DATA])).toMatchObject({ found: ALL, missingColumns: false });
    expect(verify([HEADER, ...DATA], bureau).found).toEqual([]);
  });

  it('works without a header, with columns reordered and values reformatted', () => {
    const order = [7, 4, 2, 0, 5, 3, 6, 1];
    const rows = shuffle(seededRandom(3), DATA).map((r) => {
      const row = [...r];
      row[PHONE] = row[PHONE]!.replace(/\D/g, '').replace(/(\d{4})(\d{3})/, '$1-$2-');
      row[0] = row[0]!.toUpperCase();
      return order.map((i) => row[i]!);
    });
    expect(verify(rows, courier, ';').found).toEqual(ALL);
  });

  it('works with renamed headers and extra columns', () => {
    const rows = [
      ['ref', ...HEADER.map((_, i) => `c${i}`), 'src'],
      ...DATA.map((r, i) => [String(i), ...r, 'dump']),
    ];
    expect(verify(rows).found).toEqual(ALL);
  });

  it('reads dates rewritten month first', () => {
    const rows = DATA.map((r) => {
      const row = [...r];
      const [, d, m, y] = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(row[DATE]!) ?? [];
      if (d) row[DATE] = `${m}/${d}/${y}`;
      return row;
    });
    expect(verify(rows).found).toEqual(ALL);
  });

  it('reports only the positions that are present', () => {
    const missing = courier.canaries[1]!.join('|');
    const rows = DATA.filter((r) => r.join('|') !== missing);
    expect(verify(rows).found).toEqual([0, 2, 3, 4]);
  });

  it('finds nothing in the real rows alone', () => {
    expect(verify(DATA.filter((r) => !canaryKeys.has(r.join('|')))).found).toEqual([]);
  });

  it('says so when a column was deleted, and fails when a value was changed', () => {
    expect(verify(DATA.map((r) => r.slice(1)))).toMatchObject({ found: [], missingColumns: true });
    const changed = DATA.map((r) =>
      canaryKeys.has(r.join('|')) ? ['Someone Else', ...r.slice(1)] : r,
    );
    expect(verify(changed).found).toEqual([]);
  });

  it('can only miss, never invent, a match when the schema is wrong', () => {
    const wrong = columns.map((c) => ({ ...c, kind: 'text' as const }));
    const file = writeCsv(DATA.filter((r) => !canaryKeys.has(r.join('|'))));
    const input = { file, columns: wrong, salt: courier.salt, digests: courier.digests };
    expect(verifyReport(input).found).toEqual([]);
  });

  it('gives up in reasonable time on a wide unrelated file', () => {
    const rows = Array.from({ length: 1000 }, (_, i) =>
      Array.from({ length: 20 }, (_, j) => `word${(i * j) % 97}`),
    );
    const text = columns.map((c) => ({ ...c, kind: 'text' as const }));
    const started = performance.now();
    const input = {
      file: writeCsv(rows),
      columns: text,
      salt: courier.salt,
      digests: courier.digests,
    };
    expect(verifyReport(input).found).toEqual([]);
    expect(performance.now() - started).toBeLessThan(20_000);
  });

  it('handles an empty file', () => {
    expect(verify([])).toMatchObject({ found: [], rows: 0, missingColumns: false });
  });
});
