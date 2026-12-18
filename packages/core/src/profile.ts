/**
 * Column profiler. Works out what each column of the master file holds (name, phone,
 * email, date, amount, category, id or free text) and how its values are written, so
 * canaries can copy the dataset's style and leaked files can be mapped back to it.
 *
 * A profile contains real values (name parts, categories, email domains, phone
 * prefixes). It stays with the owner's service. `maskProfile` gives a version with
 * shapes and ranges only, which is the most that may be sent to an AI model.
 */
import type { Row } from './csv.js';
import {
  detectAmountFormat,
  detectCase,
  detectDateFormat,
  shapeOf,
  type AmountFormat,
  type CaseStyle,
  type DateFormat,
} from './format.js';
import { headerKindHint } from './headers.js';
import {
  normalizeValue,
  type ColumnKind,
  type NormalizeOptions,
  type SchemaColumn,
} from './normalize.js';

export interface Counted<T> {
  value: T;
  count: number;
}

export type EmailStyle = 'first.last' | 'first_last' | 'f.last' | 'firstlast' | 'other';

export interface ColumnProfile {
  /** The column's header in the master file. */
  header: string;
  kind: ColumnKind;
  options: NormalizeOptions;
  filled: number;
  distinct: number;
  caseStyle: CaseStyle;
  /** Most common value shapes (digits to 9, letters to A/a). Safe to share. */
  shapes: Counted<string>[];
  date?: { format: DateFormat; min: string; max: string };
  amount?: { format: AmountFormat; min: number; max: number };
  /** Phone layouts with the real leading digits (all but the last 7) seen with them. */
  phone?: { patterns: Counted<{ shape: string; prefix: string }>[] };
  email?: { domains: Counted<string>[]; styles: Counted<EmailStyle>[]; digitSuffixRate: number };
  name?: { first: string[]; last: string[]; words: number };
  category?: { values: Counted<string>[] };
  id?: { shapes: Counted<string>[] };
  text?: { values: string[] };
}

export interface DatasetProfile {
  rowCount: number;
  columns: ColumnProfile[];
}

const SAMPLE = 2000;

function counted<T>(items: readonly T[], key: (t: T) => string = String): Counted<T>[] {
  const map = new Map<string, Counted<T>>();
  for (const item of items) {
    const k = key(item);
    const entry = map.get(k);
    if (entry) entry.count++;
    else map.set(k, { value: item, count: 1 });
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

function mostCommon<T>(items: readonly T[], key: (t: T) => string = String): T | undefined {
  return counted(items, key)[0]?.value;
}

function fraction(values: readonly string[], test: (v: string) => boolean): number {
  if (values.length === 0) return 0;
  return values.filter(test).length / values.length;
}

function digits(value: string): string {
  return value.replace(/\D/g, '');
}

function readable(kind: ColumnKind, value: string, options: NormalizeOptions = {}): boolean {
  try {
    normalizeValue(kind, value, options);
    return true;
  } catch {
    return false;
  }
}

export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

export const isDate = (v: string) => detectDateFormat(v) !== undefined && readable('date', v);

export const isPhone = (v: string) => {
  const t = v.trim();
  if (!/^\+?[\d\s().-]+$/.test(t) || /^\d+[.,]\d{1,2}$/.test(t)) return false;
  const n = digits(t).length;
  if (n < 7 || n > 15) return false;
  return /[+\s()-]/.test(t) || t.startsWith('0') || n >= 10;
};

/** A number, optionally with a currency symbol or a code of up to 3 letters before or after it. */
export const isAmount = (v: string) => {
  const core = v
    .trim()
    .replace(/^[A-Za-z]{1,3}\.?\s?/, '')
    .replace(/\s?[A-Za-z]{1,3}$/, '');
  return (
    /\d/.test(core) &&
    !/\p{L}/u.test(core) &&
    detectAmountFormat(v) !== undefined &&
    readable('amount', v)
  );
};

export const isIdLike = (v: string) =>
  /^[A-Za-z0-9][A-Za-z0-9\-_./]{2,31}$/.test(v.trim()) && /\d/.test(v);

export const isNameLike = (v: string) => /^[\p{L}'.-]+(\s+[\p{L}'.-]+){1,3}$/u.test(v.trim());

/** Decides a column's kind from its header hint and the share of values of each shape. */
export function detectKind(header: string, values: readonly string[]): ColumnKind {
  const filled = values.filter((v) => v.trim() !== '');
  const distinct = new Set(filled).size;
  const unique = filled.length === 0 ? 0 : distinct / filled.length;
  const shareOf: Record<ColumnKind, () => number> = {
    email: () => fraction(filled, isEmail),
    date: () => fraction(filled, isDate),
    phone: () => fraction(filled, isPhone),
    amount: () => fraction(filled, isAmount),
    id: () => (unique >= 0.9 ? fraction(filled, isIdLike) : 0),
    name: () => fraction(filled, isNameLike),
    category: () => (distinct <= Math.max(12, filled.length * 0.05) ? 1 : 0),
    text: () => 1,
  };

  const hint = headerKindHint(header);
  // 'text' is the weakest kind: let the values show whether it is really a category.
  if (hint && hint !== 'text' && shareOf[hint]() >= 0.6) return hint;

  if (shareOf.email() >= 0.9) return 'email';
  if (shareOf.date() >= 0.9) return 'date';
  if (shareOf.phone() >= 0.9) return 'phone';
  const sameShape = counted(filled.map(shapeOf))[0]?.count ?? 0;
  if (unique >= 0.95 && shareOf.id() >= 0.9 && sameShape >= filled.length * 0.8) return 'id';
  if (shareOf.amount() >= 0.9) return 'amount';
  if (shareOf.name() >= 0.9 && unique >= 0.5) return 'name';
  if (shareOf.category() === 1) return 'category';
  return 'text';
}

function emailStyle(local: string): EmailStyle {
  const l = local.toLowerCase().replace(/\d+$/, '');
  if (/^\p{L}\.\p{L}{2,}$/u.test(l)) return 'f.last';
  if (/^\p{L}{2,}\.\p{L}{2,}$/u.test(l)) return 'first.last';
  if (/^\p{L}+_\p{L}+$/u.test(l)) return 'first_last';
  if (/^\p{L}+$/u.test(l)) return 'firstlast';
  return 'other';
}

/** Day-first unless the values show month-first (a second part above 12). */
function dayFirstOf(values: readonly string[]): boolean {
  let dayFirst = 0;
  let monthFirst = 0;
  for (const v of values) {
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}$/.exec(v.trim());
    if (!m) continue;
    if (Number(m[1]) > 12) dayFirst++;
    if (Number(m[2]) > 12) monthFirst++;
  }
  return monthFirst <= dayFirst;
}

export function profileColumn(header: string, allValues: readonly string[]): ColumnProfile {
  const values = allValues.map((v) => v.trim()).filter((v) => v !== '');
  const sample = values.slice(0, SAMPLE);
  const kind = detectKind(header, sample);
  const options: NormalizeOptions = kind === 'date' ? { dayFirst: dayFirstOf(sample) } : {};
  const profile: ColumnProfile = {
    header,
    kind,
    options,
    filled: values.length,
    distinct: new Set(values).size,
    caseStyle: mostCommon(sample.map(detectCase)) ?? 'mixed',
    shapes: counted(sample.map(shapeOf)).slice(0, 5),
  };
  const ok = sample.filter((v) => readable(kind, v, options));

  switch (kind) {
    case 'date': {
      const iso = ok.map((v) => normalizeValue('date', v, options)).sort();
      const format = mostCommon(
        ok.map((v) => detectDateFormat(v, options.dayFirst)).filter((f) => f !== undefined),
        (f) => JSON.stringify(f),
      );
      if (format && iso.length > 0)
        profile.date = { format, min: iso[0]!, max: iso[iso.length - 1]! };
      break;
    }
    case 'amount': {
      const numbers = ok.map((v) => Number(normalizeValue('amount', v)));
      const format = mostCommon(
        ok.map(detectAmountFormat).filter((f) => f !== undefined),
        (f) => JSON.stringify(f),
      );
      if (format && numbers.length > 0) {
        profile.amount = { format, min: Math.min(...numbers), max: Math.max(...numbers) };
      }
      break;
    }
    case 'phone': {
      const patterns = ok.map((v) => {
        const d = digits(v);
        return { shape: shapeOf(v), prefix: d.slice(0, Math.max(0, d.length - 7)) };
      });
      profile.phone = { patterns: counted(patterns, (p) => `${p.shape}|${p.prefix}`).slice(0, 20) };
      break;
    }
    case 'email': {
      const parts = ok.map((v) => v.split('@') as [string, string]);
      profile.email = {
        domains: counted(parts.map(([, d]) => d.toLowerCase())).slice(0, 20),
        styles: counted(parts.map(([l]) => emailStyle(l))),
        digitSuffixRate: fraction(
          parts.map(([l]) => l),
          (l) => /\d$/.test(l),
        ),
      };
      break;
    }
    case 'name': {
      const words = sample.map((v) => v.split(/\s+/));
      profile.name = {
        first: [...new Set(words.map((w) => w[0]!))],
        last: [...new Set(words.filter((w) => w.length > 1).map((w) => w[w.length - 1]!))],
        words: mostCommon(words.map((w) => w.length)) ?? 2,
      };
      break;
    }
    case 'category':
      profile.category = { values: counted(values) };
      break;
    case 'id':
      profile.id = { shapes: counted(sample.map(shapeOf)).slice(0, 5) };
      break;
    case 'text':
      profile.text = { values: [...new Set(sample)].slice(0, 500) };
      break;
  }
  return profile;
}

/** Profiles a master file. The first row must be the header. */
export function profileDataset(rows: readonly Row[]): DatasetProfile {
  const [header, ...body] = rows;
  if (!header || header.length === 0) throw new Error('the file has no header row');
  if (body.length === 0) throw new Error('the file has no data rows');
  const width = header.length;
  if (body.some((r) => r.length !== width)) {
    throw new Error(`every row must have ${width} columns, like the header`);
  }
  return {
    rowCount: body.length,
    columns: header.map((h, i) =>
      profileColumn(
        h,
        body.map((r) => r[i]!),
      ),
    ),
  };
}

export function schemaOf(profile: DatasetProfile): SchemaColumn[] {
  return profile.columns.map((c) => ({ kind: c.kind, options: c.options }));
}

export interface MaskedColumn {
  header: string;
  kind: ColumnKind;
  filled: number;
  distinct: number;
  shapes: string[];
  range?: { min: string; max: string };
}

/** Column names, kinds, masked shapes and ranges only: no real values. */
export function maskProfile(profile: DatasetProfile): {
  rowCount: number;
  columns: MaskedColumn[];
} {
  return {
    rowCount: profile.rowCount,
    columns: profile.columns.map((c) => {
      const masked: MaskedColumn = {
        header: c.header,
        kind: c.kind,
        filled: c.filled,
        distinct: c.distinct,
        shapes: c.shapes.map((s) => s.value),
      };
      if (c.date) masked.range = { min: c.date.min, max: c.date.max };
      if (c.amount) masked.range = { min: String(c.amount.min), max: String(c.amount.max) };
      return masked;
    }),
  };
}
