/**
 * Value normalization.
 *
 * A leaker may reformat values (case, spacing, phone formats, date formats,
 * currency symbols). Canaries are committed in canonical form, and leaked values
 * are canonicalized the same way before matching, so formatting changes do not
 * hide a canary.
 */

export const COLUMN_KINDS = [
  'name',
  'phone',
  'email',
  'date',
  'amount',
  'category',
  'id',
  'text',
] as const;

export type ColumnKind = (typeof COLUMN_KINDS)[number];

export interface NormalizeOptions {
  /** For dates like 03/04/2024: true reads day first (3 April), false reads month first. */
  dayFirst?: boolean;
}

/** Number of trailing phone digits kept, so +234 803 123 4567 and 0803 123 4567 compare equal. */
export const PHONE_DIGITS = 10;

export class NormalizeError extends Error {
  constructor(
    readonly kind: ColumnKind,
    readonly raw: string,
    reason: string,
  ) {
    super(`cannot normalize ${kind} value: ${reason}`);
    this.name = 'NormalizeError';
  }
}

function basicText(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/\p{Cc}+/gu, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeName(raw: string): string {
  // Keep letters, digits and single spaces; drop punctuation such as O'Brien -> obrien.
  return basicText(raw)
    .replace(/[^\p{L}\p{N} ]+/gu, '')
    .replace(/ +/g, ' ')
    .trim();
}

function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D+/g, '');
  if (digits.length < 7) {
    throw new NormalizeError('phone', raw, 'fewer than 7 digits');
  }
  return digits.slice(-PHONE_DIGITS);
}

function normalizeEmail(raw: string): string {
  const value = raw.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(value)) {
    throw new NormalizeError('email', raw, 'not an email address');
  }
  return value;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function validDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || y < 1000 || y > 9999) return false;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= days;
}

function expandYear(y: number): number {
  if (y >= 100) return y;
  return y >= 70 ? 1900 + y : 2000 + y;
}

function normalizeDate(raw: string, options: NormalizeOptions): string {
  const value = raw.trim().toLowerCase();
  let y: number | undefined;
  let m: number | undefined;
  let d: number | undefined;

  // 2024-04-03, 2024/04/03, 2024.04.03, optionally followed by a time.
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[t ].*)?$/.exec(value);
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  }

  // 03/04/2024 or 03-04-24: day or month first.
  if (y === undefined) {
    match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(value);
    if (match) {
      const a = Number(match[1]);
      const b = Number(match[2]);
      y = expandYear(Number(match[3]));
      if (a > 12) [d, m] = [a, b];
      else if (b > 12) [m, d] = [a, b];
      else if (options.dayFirst === false) [m, d] = [a, b];
      else [d, m] = [a, b];
    }
  }

  // 3 Apr 2024, 3 April 2024, Apr 3 2024, April 3, 2024.
  if (y === undefined) {
    match = /^(\d{1,2})\s+([a-z]{3,})\.?,?\s+(\d{4})$/.exec(value);
    if (match && MONTHS[match[2]!.slice(0, 3)] !== undefined) {
      [d, m, y] = [Number(match[1]), MONTHS[match[2]!.slice(0, 3)], Number(match[3])];
    }
  }
  if (y === undefined) {
    match = /^([a-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(value);
    if (match && MONTHS[match[1]!.slice(0, 3)] !== undefined) {
      [m, d, y] = [MONTHS[match[1]!.slice(0, 3)], Number(match[2]), Number(match[3])];
    }
  }

  if (y === undefined || m === undefined || d === undefined || !validDate(y, m, d)) {
    throw new NormalizeError('date', raw, 'unrecognized date');
  }
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function normalizeAmount(raw: string): string {
  let value = raw.trim().replace(/[^\d.,-]/g, '');
  const negative = value.startsWith('-') || /^\(.*\)$/.test(raw.trim());
  value = value.replace(/-/g, '');
  const lastDot = value.lastIndexOf('.');
  const lastComma = value.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    // Whichever separator comes last is the decimal point: 1,234.56 or 1.234,56.
    const decimal = lastDot > lastComma ? '.' : ',';
    const group = decimal === '.' ? ',' : '.';
    value = value.split(group).join('').replace(decimal, '.');
  } else if (lastComma >= 0) {
    // 1,234 is a thousands group; 12,5 is a decimal comma.
    const tail = value.length - lastComma - 1;
    value = tail === 3 ? value.replace(/,/g, '') : value.replace(/,/g, '.');
  }
  if (!/^\d+(\.\d+)?$/.test(value)) {
    throw new NormalizeError('amount', raw, 'not a number');
  }
  const cents = Math.round(Number(value) * 100);
  const fixed = (cents / 100).toFixed(2);
  return negative && cents !== 0 ? `-${fixed}` : fixed;
}

function normalizeId(raw: string): string {
  return basicText(raw).replace(/[\s\-_.]+/g, '');
}

/** Canonical form of one value of the given kind. Throws NormalizeError if it cannot be read. */
export function normalizeValue(
  kind: ColumnKind,
  raw: string,
  options: NormalizeOptions = {},
): string {
  switch (kind) {
    case 'name':
      return normalizeName(raw);
    case 'phone':
      return normalizePhone(raw);
    case 'email':
      return normalizeEmail(raw);
    case 'date':
      return normalizeDate(raw, options);
    case 'amount':
      return normalizeAmount(raw);
    case 'id':
      return normalizeId(raw);
    case 'category':
    case 'text':
      return basicText(raw);
  }
}

/** Separates fields in a canonical row. A control character, so it cannot appear in normalized values. */
export const FIELD_SEPARATOR = '\u001f';

export interface SchemaColumn {
  kind: ColumnKind;
  options?: NormalizeOptions;
}

/**
 * Canonical form of a whole row: each value normalized by its column's kind, in schema
 * order, joined by FIELD_SEPARATOR. This string is what a canary digest commits to.
 */
export function canonicalRow(schema: readonly SchemaColumn[], values: readonly string[]): string {
  if (values.length !== schema.length) {
    throw new Error(`row has ${values.length} values but the schema has ${schema.length} columns`);
  }
  return schema
    .map((column, i) => {
      const value = normalizeValue(column.kind, values[i]!, column.options);
      if (value.includes(FIELD_SEPARATOR)) {
        throw new Error('normalized value contains the field separator');
      }
      return value;
    })
    .join(FIELD_SEPARATOR);
}
