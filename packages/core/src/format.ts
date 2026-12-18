/**
 * Value formats. Canaries must look like the real rows around them, so each column's
 * style (date layout, currency and separators, phone layout, id shape, letter case) is
 * detected from real values and reused when canary values are written.
 */

// ------------------------------------------------------------------ letter case

export type CaseStyle = 'title' | 'upper' | 'lower' | 'mixed';

export function detectCase(value: string): CaseStyle {
  const letters = value.replace(/[^\p{L}]/gu, '');
  if (letters === '') return 'mixed';
  if (letters === letters.toUpperCase()) return 'upper';
  if (letters === letters.toLowerCase()) return 'lower';
  const words = value.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  const isTitle = words.every((w) => {
    const first = w.match(/\p{L}/u)?.[0] ?? '';
    return first === first.toUpperCase();
  });
  return isTitle ? 'title' : 'mixed';
}

export function applyCase(value: string, style: CaseStyle): string {
  switch (style) {
    case 'upper':
      return value.toUpperCase();
    case 'lower':
      return value.toLowerCase();
    case 'title':
      return value
        .toLowerCase()
        .replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
    case 'mixed':
      return value;
  }
}

// ------------------------------------------------------------------ dates

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export type DateFormat =
  | { type: 'ymd'; sep: string }
  | { type: 'dmy' | 'mdy'; sep: string; year: 2 | 4; pad: boolean }
  | { type: 'd-mon-y'; month: 'short' | 'long' }
  | { type: 'mon-d-y'; month: 'short' | 'long'; comma: boolean };

/** Detects the layout of one date value. `dayFirst` settles 03/04/2024-style values. */
export function detectDateFormat(value: string, dayFirst = true): DateFormat | undefined {
  const v = value.trim();
  let m = /^\d{4}([-/.])\d{1,2}\1\d{1,2}$/.exec(v);
  if (m) return { type: 'ymd', sep: m[1]! };
  m = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{2}|\d{4})$/.exec(v);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[3]);
    const pad = m[1]!.length === 2 && m[3]!.length === 2;
    const year = m[4]!.length === 4 ? 4 : 2;
    const type = a > 12 ? 'dmy' : b > 12 ? 'mdy' : dayFirst ? 'dmy' : 'mdy';
    return { type, sep: m[2]!, year, pad };
  }
  m = /^\d{1,2}\s+([A-Za-z]+)\.?,?\s+\d{4}$/.exec(v);
  if (m) return { type: 'd-mon-y', month: m[1]!.length > 3 ? 'long' : 'short' };
  m = /^([A-Za-z]+)\.?\s+\d{1,2}(,?)\s+\d{4}$/.exec(v);
  if (m)
    return { type: 'mon-d-y', month: m[1]!.length > 3 ? 'long' : 'short', comma: m[2] === ',' };
  return undefined;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Writes an ISO date (YYYY-MM-DD) in the given layout. */
export function formatDate(iso: string, format: DateFormat): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new Error(`not an ISO date: ${iso}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const monthName = (style: 'short' | 'long') =>
    (style === 'long' ? MONTHS_LONG : MONTHS_SHORT)[mo - 1]!;
  switch (format.type) {
    case 'ymd':
      return [y, pad2(mo), pad2(d)].join(format.sep);
    case 'dmy':
    case 'mdy': {
      const dd = format.pad ? pad2(d) : String(d);
      const mm = format.pad ? pad2(mo) : String(mo);
      const yy = format.year === 4 ? String(y) : pad2(y % 100);
      return (format.type === 'dmy' ? [dd, mm, yy] : [mm, dd, yy]).join(format.sep);
    }
    case 'd-mon-y':
      return `${d} ${monthName(format.month)} ${y}`;
    case 'mon-d-y':
      return `${monthName(format.month)} ${d}${format.comma ? ',' : ''} ${y}`;
  }
}

// ------------------------------------------------------------------ amounts

export interface AmountFormat {
  prefix: string;
  suffix: string;
  /** Thousands separator, or '' for none. */
  group: string;
  decimal: string;
  decimals: number;
}

/**
 * Detects currency symbols, separators and decimal places. Separator rules match
 * normalizeValue('amount'): the last of '.' and ',' is the decimal point when both appear;
 * a lone ',' followed by exactly three digits is a thousands separator; otherwise a lone
 * separator is the decimal point.
 */
export function detectAmountFormat(value: string): AmountFormat | undefined {
  const m = /^([^\d-]*?)(-?\d[\d.,\s]*\d|-?\d)([^\d]*)$/.exec(value.trim());
  if (!m) return undefined;
  const prefix = m[1] ?? '';
  const number = (m[2] ?? '').replace(/^-/, '');
  const suffix = m[3] ?? '';
  const space = /\d\s\d/.test(number) ? ' ' : '';
  const lastDot = number.lastIndexOf('.');
  const lastComma = number.lastIndexOf(',');
  const tail = (at: number) => number.length - at - 1;

  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? '.' : ',';
    const at = Math.max(lastDot, lastComma);
    return { prefix, suffix, group: decimal === '.' ? ',' : '.', decimal, decimals: tail(at) };
  }
  if (lastComma >= 0) {
    return tail(lastComma) === 3
      ? { prefix, suffix, group: ',', decimal: '.', decimals: 0 }
      : { prefix, suffix, group: space, decimal: ',', decimals: tail(lastComma) };
  }
  if (lastDot >= 0) {
    return { prefix, suffix, group: space, decimal: '.', decimals: tail(lastDot) };
  }
  return { prefix, suffix, group: space, decimal: '.', decimals: 0 };
}

export function formatAmount(value: number, format: AmountFormat): string {
  const negative = value < 0;
  const fixed = Math.abs(value).toFixed(format.decimals);
  const [whole = '0', frac] = fixed.split('.');
  const grouped = format.group ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, format.group) : whole;
  const body = frac !== undefined ? `${grouped}${format.decimal}${frac}` : grouped;
  return `${format.prefix}${negative ? '-' : ''}${body}${format.suffix}`;
}

// ------------------------------------------------------------------ digit templates (phones, ids)

/**
 * A shape template: digits become '9', upper-case letters 'A', lower-case letters 'a',
 * everything else is kept. '+234 803 555 0142' becomes '+999 999 999 9999'.
 */
export function shapeOf(value: string): string {
  return value
    .replace(/\d/g, '9')
    .replace(/\p{Lu}/gu, 'A')
    .replace(/\p{Ll}/gu, 'a');
}

/** Masks a value to its shape, for profiles that must not reveal real data. */
export const maskValue = shapeOf;

/**
 * Fills a shape template from a list of characters, one per placeholder (9, A or a).
 * Extra placeholders are an error; this keeps formats exact.
 */
export function fillShape(template: string, chars: readonly string[]): string {
  let i = 0;
  const out = template.replace(/[9Aa]/g, () => {
    const ch = chars[i++];
    if (ch === undefined) throw new Error('not enough characters for template');
    return ch;
  });
  if (i !== chars.length) throw new Error('too many characters for template');
  return out;
}
