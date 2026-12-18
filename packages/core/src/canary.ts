/**
 * Canary generation and validation. A canary is a fake row that exists only in one
 * partner's copy. It must:
 *
 * - look like the real rows (same formats, value ranges and categories), so a leaker
 *   cannot spot and delete it;
 * - not collide with any real row;
 * - be unique across every license of the dataset, so a match names one partner.
 *
 * Identifying values (names, phones, emails, ids) carry the attribution, so they are what
 * must never repeat. Generated rows are validated before use, and the same validator
 * checks rows from any other source (such as an AI model).
 */
import type { Row } from './csv.js';
import { applyCase, fillShape, formatAmount, formatDate, shapeOf } from './format.js';
import { canonicalRow, normalizeValue, type ColumnKind } from './normalize.js';
import type { ColumnProfile, DatasetProfile, EmailStyle } from './profile.js';
import { schemaOf } from './profile.js';
import { pick, pickWeighted, randomInt, secureRandom, type Random } from './random.js';

export const DEFAULT_CANARY_COUNT = 5;

/** Kinds whose values identify a row. Canaries must never share these with anything. */
export const IDENTIFYING_KINDS: readonly ColumnKind[] = ['name', 'phone', 'email', 'id'];

/**
 * Keys for a row's identifying values, as `<column>:<canonical value>`. The service keeps
 * the keys of every issued canary so new canaries never reuse them.
 */
export function identifyingKeys(profile: DatasetProfile, row: Row): string[] {
  const keys: string[] = [];
  profile.columns.forEach((column, i) => {
    if (!IDENTIFYING_KINDS.includes(column.kind)) return;
    const value = row[i]?.trim() ?? '';
    if (value === '') return;
    try {
      keys.push(`${i}:${normalizeValue(column.kind, value, column.options)}`);
    } catch {
      // Unreadable real values cannot collide with a valid canary.
    }
  });
  return keys;
}

/** What canaries are checked against: the master file and everything issued before. */
export interface CanaryIndex {
  rows: Set<string>;
  keys: Set<string>;
}

export function indexRows(profile: DatasetProfile, rows: readonly Row[]): CanaryIndex {
  const schema = schemaOf(profile);
  const index: CanaryIndex = { rows: new Set(), keys: new Set() };
  for (const row of rows) {
    try {
      index.rows.add(canonicalRow(schema, row));
    } catch {
      // A row with an unreadable value cannot equal a valid canary.
    }
    for (const key of identifyingKeys(profile, row)) index.keys.add(key);
  }
  return index;
}

/**
 * Reasons a canary row is unusable; empty when it is fine. Checks shape (every value
 * readable as its column's kind and within its observed formats and ranges), collision
 * with real rows, and reuse of any identifying value.
 */
export function validateCanary(
  profile: DatasetProfile,
  row: Row,
  ...indexes: readonly CanaryIndex[]
): string[] {
  const problems: string[] = [];
  const { columns } = profile;
  if (row.length !== columns.length) {
    return [`row has ${row.length} values but the dataset has ${columns.length} columns`];
  }
  columns.forEach((column, i) => {
    const value = row[i]!;
    if (value.trim() === '') {
      problems.push(`${column.header}: empty`);
      return;
    }
    let canonical: string;
    try {
      canonical = normalizeValue(column.kind, value, column.options);
    } catch {
      problems.push(`${column.header}: not a valid ${column.kind}`);
      return;
    }
    const knownShapes = column.shapes.map((s) => s.value);
    if (['phone', 'id', 'date'].includes(column.kind) && !knownShapes.includes(shapeOf(value))) {
      problems.push(`${column.header}: format differs from the dataset`);
    }
    if (column.date && (canonical < column.date.min || canonical > column.date.max)) {
      problems.push(`${column.header}: outside the dataset's date range`);
    }
    if (column.amount) {
      const n = Number(canonical);
      if (n < column.amount.min || n > column.amount.max) {
        problems.push(`${column.header}: outside the dataset's value range`);
      }
    }
    if (column.category && !column.category.values.some((v) => v.value === value)) {
      problems.push(`${column.header}: not one of the dataset's categories`);
    }
  });
  if (problems.length > 0) return problems;

  const canonical = canonicalRow(schemaOf(profile), row);
  const keys = identifyingKeys(profile, row);
  for (const index of indexes) {
    if (index.rows.has(canonical)) problems.push('same as an existing row');
    const reused = keys.filter((k) => index.keys.has(k));
    for (const key of reused) {
      const column = columns[Number(key.split(':')[0])]!;
      problems.push(`${column.header}: value already used`);
    }
  }
  return problems;
}

// ------------------------------------------------------------------ value generators

function nameWords(value: string): string[] {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}]/gu, ''))
    .filter((w) => w !== '');
}

function randomDigits(rng: Random, n: number): string {
  return Array.from({ length: n }, () => String(randomInt(rng, 0, 9))).join('');
}

function genName(rng: Random, c: ColumnProfile): string {
  const pools = c.name!;
  const words = [pick(rng, pools.first)];
  for (let i = 2; i < pools.words; i++) words.push(pick(rng, pools.first));
  if (pools.words > 1) words.push(pick(rng, pools.last.length > 0 ? pools.last : pools.first));
  return applyCase(words.join(' '), c.caseStyle);
}

function genPhone(rng: Random, c: ColumnProfile): string {
  const patterns = c.phone!.patterns;
  const { shape, prefix } = pickWeighted(
    rng,
    patterns.map((p) => p.value),
    patterns.map((p) => p.count),
  );
  const slots = (shape.match(/9/g) ?? []).length;
  const fixed = prefix.length <= slots ? prefix : '';
  const all = fixed + randomDigits(rng, slots - fixed.length);
  return fillShape(shape, [...all]);
}

function genEmail(rng: Random, c: ColumnProfile, name: string | undefined): string {
  const e = c.email!;
  const words = name ? nameWords(name) : [];
  const first = words[0] ?? randomLetters(rng, 6);
  const last = words[words.length - 1] ?? randomLetters(rng, 7);
  const style: EmailStyle = pickWeighted(
    rng,
    e.styles.map((s) => s.value),
    e.styles.map((s) => s.count),
  );
  const local = {
    'first.last': `${first}.${last}`,
    first_last: `${first}_${last}`,
    'f.last': `${first[0]}.${last}`,
    firstlast: `${first}${last}`,
    other: `${first}${last[0]}`,
  }[style];
  const digits =
    rng.next() < Math.max(e.digitSuffixRate, 0.15) ? String(randomInt(rng, 1, 99)) : '';
  const domain = pickWeighted(
    rng,
    e.domains.map((d) => d.value),
    e.domains.map((d) => d.count),
  );
  return applyCase(`${local}${digits}@${domain}`, c.caseStyle === 'upper' ? 'upper' : 'lower');
}

function randomLetters(rng: Random, n: number): string {
  return Array.from({ length: n }, () => String.fromCharCode(97 + randomInt(rng, 0, 25))).join('');
}

function genDate(rng: Random, c: ColumnProfile): string {
  const { min, max, format } = c.date!;
  const start = Date.parse(`${min}T00:00:00Z`);
  const end = Date.parse(`${max}T00:00:00Z`);
  const day = randomInt(rng, 0, Math.round((end - start) / 86_400_000));
  const iso = new Date(start + day * 86_400_000).toISOString().slice(0, 10);
  return formatDate(iso, format);
}

function genAmount(rng: Random, c: ColumnProfile): string {
  const { min, max, format } = c.amount!;
  const scale = 10 ** format.decimals;
  const value = randomInt(rng, Math.ceil(min * scale), Math.floor(max * scale)) / scale;
  return formatAmount(value, format);
}

function genId(rng: Random, real: readonly string[]): string {
  const template = pick(rng, real);
  const runs = template.match(/\d+/g) ?? [];
  if (runs.length === 1) {
    // One number inside a fixed code (CUS-010023): stay within the real numbers' range.
    const width = runs[0]!.length;
    const numbers = real
      .map((v) => v.match(/\d+/g))
      .filter((m): m is RegExpMatchArray => m?.length === 1 && m[0].length === width)
      .map((m) => Number(m[0]));
    let lo = Math.min(...numbers);
    let hi = Math.max(...numbers);
    // Dense, sequential ids (1, 2, 3...) leave no free number in range, so reach a little
    // past either end, as new records would, while keeping the same number of digits.
    // 50 numbers leave room for at least 10 licenses of 5 canaries.
    if (new Set(numbers).size / (hi - lo + 1) > 0.9) {
      const extra = Math.max(50, Math.ceil(numbers.length * 0.1));
      const above = Math.min(10 ** width - 1, hi + extra) - hi;
      hi += above;
      lo = Math.max(0, lo - (extra - above));
    }
    const n = randomInt(rng, lo, hi);
    return template.replace(/\d+/, String(n).padStart(width, '0'));
  }
  return template.replace(/\d/g, () => String(randomInt(rng, 0, 9)));
}

function genRow(rng: Random, profile: DatasetProfile, body: readonly Row[]): Row {
  const row: Row = new Array<string>(profile.columns.length).fill('');
  const order = profile.columns
    .map((_, i) => i)
    .sort((a, b) => {
      // Names first, so emails can be built from them.
      const rank = (i: number) => (profile.columns[i]!.kind === 'name' ? 0 : 1);
      return rank(a) - rank(b);
    });
  const nameIndex = profile.columns.findIndex((c) => c.kind === 'name');
  for (const i of order) {
    const c = profile.columns[i]!;
    const real = body.map((r) => r[i]!.trim()).filter((v) => v !== '');
    switch (c.kind) {
      case 'name':
        row[i] = genName(rng, c);
        break;
      case 'phone':
        row[i] = genPhone(rng, c);
        break;
      case 'email':
        row[i] = genEmail(rng, c, nameIndex >= 0 ? row[nameIndex] : undefined);
        break;
      case 'date':
        row[i] = genDate(rng, c);
        break;
      case 'amount':
        row[i] = genAmount(rng, c);
        break;
      case 'category':
        row[i] = pickWeighted(
          rng,
          c.category!.values.map((v) => v.value),
          c.category!.values.map((v) => v.count),
        );
        break;
      case 'id':
        row[i] = genId(rng, real);
        break;
      case 'text':
        row[i] = pick(rng, real);
        break;
    }
  }
  return row;
}

export interface GenerateOptions {
  count?: number;
  /** Defaults to a cryptographic source. Pass a seeded one only for tests and demos. */
  rng?: Random;
  /** Canaries already issued on this dataset (all licenses), so none are reused. */
  issued?: CanaryIndex;
  /** Attempts per canary before giving up. */
  maxAttempts?: number;
}

export class CanaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CanaryError';
  }
}

/**
 * Generates canary rows in the dataset's style. `rows` is the master file with its header.
 * Every row returned has passed validateCanary against the master file, the issued
 * canaries and the other new canaries.
 */
export function generateCanaries(
  profile: DatasetProfile,
  rows: readonly Row[],
  options: GenerateOptions = {},
): Row[] {
  const count = options.count ?? DEFAULT_CANARY_COUNT;
  const rng = options.rng ?? secureRandom();
  const maxAttempts = options.maxAttempts ?? 500;
  const body = rows.slice(1);
  const master = indexRows(profile, body);
  const issued = options.issued ?? { rows: new Set<string>(), keys: new Set<string>() };
  const fresh: CanaryIndex = { rows: new Set(), keys: new Set() };
  const schema = schemaOf(profile);
  const out: Row[] = [];

  while (out.length < count) {
    let accepted = false;
    for (let attempt = 0; attempt < maxAttempts && !accepted; attempt++) {
      const row = genRow(rng, profile, body);
      if (validateCanary(profile, row, master, issued, fresh).length > 0) continue;
      out.push(row);
      fresh.rows.add(canonicalRow(schema, row));
      for (const key of identifyingKeys(profile, row)) fresh.keys.add(key);
      accepted = true;
    }
    if (!accepted) {
      throw new CanaryError(
        `could not make canary ${out.length + 1} of ${count}: the dataset has too little variety`,
      );
    }
  }
  return out;
}
