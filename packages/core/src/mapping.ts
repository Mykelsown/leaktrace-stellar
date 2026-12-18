/**
 * Maps a leaked file's columns back to the master file's columns. Leakers rename,
 * translate, abbreviate and reorder columns, drop the header, reformat values and mix in
 * other data, so mapping uses several signals:
 *
 * - values: share of a leaked column's values readable as the master column's kind;
 * - overlap: share of its values (canonical form) found in the master column, which is
 *   the strongest signal because most leaked rows are real rows;
 * - headers: same name, or a synonym of the same kind, when there is a header row.
 *
 * Dates are read both day-first and month-first; the reading that overlaps more wins.
 */
import type { Row } from './csv.js';
import { headerKindHint, normalizeHeader } from './headers.js';
import { normalizeValue, type ColumnKind, type NormalizeOptions } from './normalize.js';
import { detectKind, isIdLike, isNameLike, type DatasetProfile } from './profile.js';

export interface ColumnMapping {
  /** Column index in the leaked file. */
  leaked: number;
  /** Column index in the master file. */
  master: number;
  leakedHeader?: string;
  masterHeader: string;
  kind: ColumnKind;
  /** How to read the leaked column's values (for dates: the day/month order it uses). */
  options: NormalizeOptions;
  score: number;
  /** Share of sampled leaked values found in the master column. */
  overlap: number;
}

export interface MappingResult {
  hasHeader: boolean;
  /** Data rows of the leaked file (the header row removed, if there was one). */
  rows: Row[];
  mappings: ColumnMapping[];
}

/** Canonical values per master column, used to measure overlap. */
export type ReferenceValues = Set<string>[];

const SAMPLE = 400;
const MIN_SCORE = 1;

function tryNormalize(
  kind: ColumnKind,
  value: string,
  options: NormalizeOptions,
): string | undefined {
  try {
    return normalizeValue(kind, value, options);
  } catch {
    return undefined;
  }
}

/** Canonical values of every master column (pass master rows and, if known, canaries). */
export function referenceValues(profile: DatasetProfile, rows: readonly Row[]): ReferenceValues {
  return profile.columns.map((column, i) => {
    const set = new Set<string>();
    for (const row of rows) {
      const value = row[i]?.trim();
      if (!value) continue;
      const canonical = tryNormalize(column.kind, value, column.options);
      if (canonical !== undefined) set.add(canonical);
    }
    return set;
  });
}

function column(rows: readonly Row[], i: number): string[] {
  return rows.map((r) => (r[i] ?? '').trim()).filter((v) => v !== '');
}

/**
 * True when the first row reads as a header: most of its cells are headers we recognise,
 * equal to a master header, or not readable as the kind of the values below them.
 */
export function detectHeader(rows: readonly Row[], profile: DatasetProfile): boolean {
  const [first, ...rest] = rows;
  if (!first || rest.length === 0) return false;
  const masterHeaders = new Set(profile.columns.map((c) => normalizeHeader(c.header)));
  const sample = rest.slice(0, 100);
  let headerLike = 0;
  first.forEach((cell, i) => {
    const value = cell.trim();
    if (value === '') return;
    if (masterHeaders.has(normalizeHeader(value)) || headerKindHint(value) !== undefined) {
      headerLike++;
      return;
    }
    const kind = detectKind('', column(sample, i));
    if (kind !== 'text' && kind !== 'category' && tryNormalize(kind, value, {}) === undefined) {
      headerLike++;
    }
  });
  return headerLike >= Math.max(1, first.filter((c) => c.trim() !== '').length / 2);
}

interface Candidate extends ColumnMapping {
  readable: number;
}

function score(
  leakedIndex: number,
  values: readonly string[],
  leakedHeader: string | undefined,
  profile: DatasetProfile,
  masterIndex: number,
  reference: ReferenceValues | undefined,
): Candidate {
  const master = profile.columns[masterIndex]!;
  const optionSets: NormalizeOptions[] =
    master.kind === 'date' ? [{ dayFirst: true }, { dayFirst: false }] : [master.options];

  let best: { options: NormalizeOptions; readable: number; overlap: number } = {
    options: master.options,
    readable: 0,
    overlap: 0,
  };
  for (const options of optionSets) {
    // Names and ids normalize from almost any text, so they must also look the part.
    const looksRight = (v: string) =>
      master.kind === 'name' ? isNameLike(v) : master.kind === 'id' ? isIdLike(v) : true;
    const canonical = values.map((v) =>
      looksRight(v) ? tryNormalize(master.kind, v, options) : undefined,
    );
    const read = canonical.filter((c): c is string => c !== undefined);
    const readable = values.length === 0 ? 0 : read.length / values.length;
    const ref = reference?.[masterIndex];
    const overlap =
      ref && read.length > 0 ? read.filter((c) => ref.has(c)).length / values.length : 0;
    if (overlap > best.overlap || (overlap === best.overlap && readable > best.readable)) {
      best = { options, readable, overlap };
    }
  }

  // Free text and categories read anything, so being readable says little on its own:
  // they need overlap with the master values or a matching header.
  const valueWeight = master.kind === 'text' || master.kind === 'category' ? 0.3 : 1;
  let total = valueWeight * best.readable + 2 * best.overlap;
  if (detectKind('', values) === master.kind) total += 0.5;
  if (leakedHeader !== undefined) {
    if (normalizeHeader(leakedHeader) === normalizeHeader(master.header)) total += 1;
    else if (headerKindHint(leakedHeader) === master.kind) total += 0.5;
  }

  const mapping: Candidate = {
    leaked: leakedIndex,
    master: masterIndex,
    masterHeader: master.header,
    kind: master.kind,
    options: best.options,
    score: Math.round(total * 1000) / 1000,
    overlap: Math.round(best.overlap * 1000) / 1000,
    readable: best.readable,
  };
  if (leakedHeader !== undefined) mapping.leakedHeader = leakedHeader;
  return mapping;
}

/**
 * Maps leaked columns to master columns, one to one, best pairs first. Columns that fit
 * nothing well (for example data mixed in from elsewhere) stay unmapped.
 */
export function mapColumns(
  leakedRows: readonly Row[],
  profile: DatasetProfile,
  reference?: ReferenceValues,
): MappingResult {
  const hasHeader = detectHeader(leakedRows, profile);
  const header = hasHeader ? leakedRows[0] : undefined;
  const rows = (hasHeader ? leakedRows.slice(1) : leakedRows).map((r) => [...r]);
  const width = Math.max(0, ...rows.map((r) => r.length));
  const sample = rows.slice(0, SAMPLE);

  const candidates: Candidate[] = [];
  for (let leaked = 0; leaked < width; leaked++) {
    const values = column(sample, leaked);
    if (values.length === 0) continue;
    for (let master = 0; master < profile.columns.length; master++) {
      candidates.push(score(leaked, values, header?.[leaked], profile, master, reference));
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  const usedLeaked = new Set<number>();
  const usedMaster = new Set<number>();
  const mappings: ColumnMapping[] = [];
  for (const c of candidates) {
    if (usedLeaked.has(c.leaked) || usedMaster.has(c.master)) continue;
    if (c.score < MIN_SCORE || c.readable < 0.5) continue;
    usedLeaked.add(c.leaked);
    usedMaster.add(c.master);
    const mapping: Partial<Candidate> & ColumnMapping = { ...c };
    delete mapping.readable;
    mappings.push(mapping);
  }
  mappings.sort((a, b) => a.leaked - b.leaked);
  return { hasHeader, rows, mappings };
}
