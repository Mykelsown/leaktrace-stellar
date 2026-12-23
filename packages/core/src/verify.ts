/**
 * Independent check of a filed report. A report reveals its license's salt and canary
 * digests, and each digest is sha256(salt || one canary row in canonical form). Given the
 * leaked file and the master file's schema (column order, kinds and date reading, no
 * values), this hashes every row and looks for those digests. It needs no canary values and
 * no master data, so anyone can run it, and it runs in the browser.
 *
 * A wrong schema can only hide a match, never create one: a row counts only when its hash
 * equals a digest that is on the ledger.
 *
 * Limit: a digest covers the whole row. A file with a deleted column or a changed value in
 * the canary rows does not verify this way, although the matcher (match.ts) may trace it.
 */
import { bytesEqual, canaryDigest, toHex } from './commitment.js';
import { parseCsv } from './csv.js';
import { normalizeHeader } from './headers.js';
import {
  FIELD_SEPARATOR,
  normalizeValue,
  type NormalizeOptions,
  type SchemaColumn,
} from './normalize.js';
import { detectKind } from './profile.js';

/** One master column as published for reported licenses: its name and type, never a value. */
export interface PublicColumn extends SchemaColumn {
  header: string;
}

export interface VerifyInput {
  file: Uint8Array | string;
  columns: readonly PublicColumn[];
  salt: Uint8Array;
  digests: readonly Uint8Array[];
}

export interface VerifyResult {
  /** Positions in the digest list whose row is in the file, in order. */
  found: number[];
  rows: number;
  /** The file has fewer columns than the original, so no row can hash to a digest. */
  missingColumns: boolean;
}

/** Rows sampled to work out what each leaked column holds. */
const SAMPLE = 500;
/** Hashes tried before giving up, so an unrelated file cannot hang the page. */
const MIN_HASH_BUDGET = 100_000;
const HASHES_PER_ROW = 12;
const STEP_BUDGET = 100_000;

/** One way to read a leaked column as a master column, with how unlikely it is. */
interface Reading {
  leaked: number;
  values: (string | undefined)[];
  penalty: number;
}

function readAs(
  cells: readonly string[],
  column: PublicColumn,
  options: NormalizeOptions | undefined,
): (string | undefined)[] {
  return cells.map((cell) => {
    if (cell.trim() === '') return undefined;
    try {
      return normalizeValue(column.kind, cell, options);
    } catch {
      return undefined;
    }
  });
}

export function verifyReport(input: VerifyInput): VerifyResult {
  const text = typeof input.file === 'string' ? input.file : new TextDecoder().decode(input.file);
  const rows = text.trim() === '' ? [] : parseCsv(text);
  const { columns, salt, digests } = input;
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const result: VerifyResult = { found: [], rows: rows.length, missingColumns: false };
  if (rows.length === 0 || columns.length === 0) return result;
  if (width < columns.length) return { ...result, missingColumns: true };

  // A header row, if there is one, is hashed like any other and simply never matches.
  const leaked = Array.from({ length: width }, (_, i) => rows.map((row) => row[i] ?? ''));
  const kinds = leaked.map((cells) => detectKind('', cells.slice(1, SAMPLE + 1)));

  const readings = columns.map((column) => {
    const out: Reading[] = [];
    leaked.forEach((cells, i) => {
      const sameHeader = normalizeHeader(cells[0]!) === normalizeHeader(column.header);
      const penalty = (sameHeader ? 0 : 1) + (kinds[i] === column.kind ? 0 : 2);
      const values = readAs(cells, column, column.options);
      if (values.some((v) => v !== undefined)) out.push({ leaked: i, values, penalty });
      if (column.kind !== 'date') return;
      // The leaker may have rewritten 03/04 as 04/03: try the other reading too.
      const other = readAs(cells, column, { dayFirst: column.options?.dayFirst === false });
      if (other.some((v, r) => v !== values[r]))
        out.push({ leaked: i, values: other, penalty: penalty + 1 });
    });
    return out.sort((a, b) => a.penalty - b.penalty);
  });
  if (readings.some((r) => r.length === 0)) return result;

  const wanted = new Map(digests.map((d, i) => [toHex(d), i]));
  let hashes = Math.max(MIN_HASH_BUDGET, rows.length * HASHES_PER_ROW);
  let steps = STEP_BUDGET;

  /** Hashes every row under one arrangement of the columns. */
  const tryArrangement = (chosen: readonly Reading[]): number[] => {
    const found = new Set<number>();
    for (let r = 0; r < rows.length && hashes > 0; r++) {
      const fields = chosen.map((c) => c.values[r]);
      if (fields.some((f) => f === undefined)) continue;
      hashes--;
      const canonical = fields.join(FIELD_SEPARATOR);
      if (canonical === '') continue;
      const digest = canaryDigest(salt, canonical);
      const position = wanted.get(toHex(digest));
      if (position !== undefined && bytesEqual(digest, digests[position]!)) found.add(position);
    }
    return [...found].sort((a, b) => a - b);
  };

  /**
   * Once a match shows which column is which, only the dates can still be misread: a date
   * like 25/03 reads the same either way, while 04/03 does not. Adds what the other
   * readings of the same columns find.
   */
  const withOtherDates = (chosen: readonly Reading[], first: readonly number[]): number[] => {
    const found = new Set(first);
    let variants: Reading[][] = [[]];
    chosen.forEach((reading, i) => {
      const same = readings[i]!.filter((other) => other.leaked === reading.leaked);
      variants = variants.flatMap((v) => same.map((other) => [...v, other])).slice(0, 16);
    });
    for (const variant of variants) for (const p of tryArrangement(variant)) found.add(p);
    return [...found].sort((a, b) => a - b);
  };

  // Arrangements in order of likelihood: every one with total penalty 0, then 1, and so on.
  const cheapest = readings.map((r) => r[0]!.penalty);
  const dearest = readings.reduce((sum, r) => sum + r[r.length - 1]!.penalty, 0);
  const search = (depth: number, left: number, chosen: Reading[]): number[] => {
    if (depth === columns.length) {
      if (left !== 0) return [];
      const found = tryArrangement(chosen);
      return found.length === 0 ? found : withOtherDates(chosen, found);
    }
    const rest = cheapest.slice(depth + 1).reduce((a, b) => a + b, 0);
    for (const reading of readings[depth]!) {
      if (hashes <= 0 || steps-- <= 0) return [];
      if (reading.penalty + rest > left) break;
      if (chosen.some((c) => c.leaked === reading.leaked)) continue;
      const found = search(depth + 1, left - reading.penalty, [...chosen, reading]);
      if (found.length > 0) return found;
    }
    return [];
  };
  for (
    let total = cheapest.reduce((a, b) => a + b, 0);
    total <= dearest && hashes > 0 && steps > 0;
    total++
  ) {
    const found = search(0, total, []);
    if (found.length > 0) return { ...result, found };
  }
  return result;
}
