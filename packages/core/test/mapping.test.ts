import { describe, expect, it } from 'vitest';
import {
  detectHeader,
  mapColumns,
  profileDataset,
  referenceValues,
  type Row,
} from '../src/index.js';
import { customers } from './fixtures/customers.js';

const rows = customers(300);
const body = rows.slice(1);
const profile = profileDataset(rows);
const reference = referenceValues(profile, body);

/** Master column index for each leaked column, as the mapper decided. */
function mapped(leaked: Row[]): Record<number, number> {
  const result = mapColumns(leaked, profile, reference);
  return Object.fromEntries(result.mappings.map((m) => [m.leaked, m.master]));
}

describe('detectHeader', () => {
  it('finds a header row, renamed or not', () => {
    expect(detectHeader(rows, profile)).toBe(true);
    const renamed = [['Nombre', 'Teléfono', 'Correo'], ...body.map((r) => r.slice(0, 3))];
    expect(detectHeader(renamed, profile)).toBe(true);
    const unknownWords = [['col a', 'col b', 'col c'], ...body.map((r) => [r[1]!, r[2]!, r[3]!])];
    expect(detectHeader(unknownWords, profile)).toBe(true);
  });

  it('sees that a file has no header row', () => {
    expect(detectHeader(body, profile)).toBe(false);
  });
});

describe('mapColumns', () => {
  it('maps an untouched file one to one', () => {
    expect(mapped(rows)).toEqual({ 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7 });
  });

  it('maps translated, abbreviated and reordered headers', () => {
    const order = [2, 0, 6, 1, 5, 3, 7, 4];
    const headers = ['Correo', 'Nombre', 'Ref', 'Tel', 'Monto', 'Fecha', 'Ciudad', 'Nivel'];
    const leaked = [headers, ...body.map((r) => order.map((i) => r[i]!))];
    expect(mapped(leaked)).toEqual(Object.fromEntries(order.map((m, l) => [l, m])));
  });

  it('maps a headerless file with reformatted values by its values alone', () => {
    const reformat = (r: Row): Row => {
      const [d, m, y] = r[3]!.split('/');
      return [
        r[2]!.toUpperCase(),
        r[1]!.replace('+234 ', '0').replace(/ /g, '-'),
        `${m}/${d}/${y}`,
        r[0]!.toLowerCase(),
      ];
    };
    const leaked = body.map(reformat);
    const result = mapColumns(leaked, profile, reference);
    expect(result.hasHeader).toBe(false);
    expect(Object.fromEntries(result.mappings.map((m) => [m.leaked, m.master]))).toEqual({
      0: 2,
      1: 1,
      2: 3,
      3: 0,
    });
    const date = result.mappings.find((m) => m.master === 3)!;
    expect(date.options).toEqual({ dayFirst: false });
    expect(date.overlap).toBeGreaterThan(0.9);
  });

  it('leaves a column of unrelated data unmapped', () => {
    const leaked = [
      ['Email', 'Notes'],
      ...body.map((r, i) => [r[2]!, `ticket ${i} closed, no follow-up needed`]),
    ];
    expect(mapped(leaked)).toEqual({ 0: 2 });
  });

  it('works without reference values, using kinds and headers', () => {
    const result = mapColumns(rows, profile);
    expect(result.mappings.map((m) => m.master)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});
