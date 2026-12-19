import { describe, expect, it } from 'vitest';
import { checkLeak, confidenceBps, fileHash, toHex, writeCsv } from '../src/index.js';
import { issueLicenses } from './fixtures/licenses.js';

const { master, profile, copies, licenses } = issueLicenses();
const check = (file: string) => checkLeak({ file, profile, masterRows: master, licenses });

describe('confidenceBps', () => {
  it('grows with each fully matched canary', () => {
    const full = (index: number) => ({
      index,
      row: index,
      fields: 8,
      mappedFields: 8,
      strong: true,
    });
    expect(confidenceBps([])).toBe(0);
    expect(confidenceBps([full(0)])).toBe(8000);
    expect(confidenceBps([full(0), full(1)])).toBe(9600);
    expect(confidenceBps([0, 1, 2, 3].map(full))).toBe(9984);
    expect(confidenceBps([{ index: 0, row: 0, fields: 4, mappedFields: 8, strong: false }])).toBe(
      4000,
    );
  });
});

describe('checkLeak', () => {
  it('names the partner whose untouched copy leaked', () => {
    const result = check(copies[1]!.csv);
    expect(result.matches).toHaveLength(1);
    const [match] = result.matches;
    expect(match).toMatchObject({ licenseId: 2, label: 'Credit Bureau', total: 5 });
    expect(match!.matchedIndices).toEqual([0, 1, 2, 3, 4]);
    expect(match!.confidenceBps).toBe(9997);
    expect(match!.found.map((f) => f.row)).toEqual(copies[1]!.positions);
  });

  it('finds nothing in the clean master file', () => {
    expect(check(writeCsv(master)).matches).toEqual([]);
  });

  it('reports every license present, most confident first', () => {
    const a = copies[0]!.rows;
    const c = copies[2]!.rows;
    const mixed = [a[0]!, ...a.slice(1).filter((_, i) => copies[0]!.positions.includes(i))];
    mixed.push(c[copies[2]!.positions[0]! + 1]!);
    const result = check(writeCsv(mixed));
    expect(result.matches.map((m) => [m.licenseId, m.matchedIndices.length])).toEqual([
      [1, 5],
      [3, 1],
    ]);
  });

  it('hashes the leaked file and changes nothing', () => {
    const file = copies[0]!.csv;
    const first = check(file);
    expect(first.fileHash).toBe(toHex(fileHash(new TextEncoder().encode(file))));
    expect(check(file)).toEqual(first);
    expect(
      checkLeak({ file: new TextEncoder().encode(file), profile, masterRows: master, licenses }),
    ).toEqual(first);
    // Three full checks: about a second normally, but slower on a busy machine.
  }, 20_000);

  it('handles an empty file', () => {
    expect(check('').matches).toEqual([]);
  });
});
