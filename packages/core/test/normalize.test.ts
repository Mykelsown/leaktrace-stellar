import { describe, expect, it } from 'vitest';
import { canonicalRow, FIELD_SEPARATOR, normalizeValue, NormalizeError } from '../src/index.js';

describe('normalizeValue', () => {
  it('folds case, accents, spacing and punctuation in names', () => {
    expect(normalizeValue('name', "  Seán   O'Brien ")).toBe('sean obrien');
    expect(normalizeValue('name', 'CHIOMA EZE-NWOSU')).toBe('chioma ezenwosu');
  });

  it('reduces phone numbers to their last ten digits', () => {
    const forms = ['+234 803 555 0142', '0803-555-0142', '(0803) 555 0142', '2348035550142'];
    for (const form of forms) expect(normalizeValue('phone', form)).toBe('8035550142');
  });

  it('rejects phone values with too few digits', () => {
    expect(() => normalizeValue('phone', '12-34')).toThrow(NormalizeError);
  });

  it('lowercases and trims emails, and rejects non-emails', () => {
    expect(normalizeValue('email', ' TBakare@Inbox.COM ')).toBe('tbakare@inbox.com');
    expect(() => normalizeValue('email', 'not an email')).toThrow(NormalizeError);
  });

  it('reads many date formats into ISO', () => {
    expect(normalizeValue('date', '2024-04-03')).toBe('2024-04-03');
    expect(normalizeValue('date', '2024/4/3 10:22')).toBe('2024-04-03');
    expect(normalizeValue('date', '03/04/2024', { dayFirst: true })).toBe('2024-04-03');
    expect(normalizeValue('date', '04/03/2024', { dayFirst: false })).toBe('2024-04-03');
    expect(normalizeValue('date', '25/12/24')).toBe('2024-12-25');
    expect(normalizeValue('date', '12/25/1999')).toBe('1999-12-25');
    expect(normalizeValue('date', '3 April 2024')).toBe('2024-04-03');
    expect(normalizeValue('date', 'Apr 3, 2024')).toBe('2024-04-03');
  });

  it('rejects impossible dates', () => {
    expect(() => normalizeValue('date', '2023-02-29')).toThrow(NormalizeError);
    expect(() => normalizeValue('date', 'yesterday')).toThrow(NormalizeError);
  });

  it('reads amounts with currency symbols and either decimal convention', () => {
    expect(normalizeValue('amount', '₦12,500.00')).toBe('12500.00');
    expect(normalizeValue('amount', '1.250,75')).toBe('1250.75');
    expect(normalizeValue('amount', '12,5')).toBe('12.50');
    expect(normalizeValue('amount', '$315.5')).toBe('315.50');
    expect(normalizeValue('amount', '-40')).toBe('-40.00');
    expect(normalizeValue('amount', '(40.00)')).toBe('-40.00');
    expect(() => normalizeValue('amount', 'n/a')).toThrow(NormalizeError);
  });

  it('strips separators from ids', () => {
    expect(normalizeValue('id', 'AC-0042 77')).toBe('ac004277');
  });

  it('removes control characters from free text', () => {
    expect(normalizeValue('text', `a${FIELD_SEPARATOR}b`)).toBe('a b');
  });
});

describe('canonicalRow', () => {
  const schema = [{ kind: 'name' as const }, { kind: 'phone' as const }];

  it('gives the same canonical row for reformatted values', () => {
    const a = canonicalRow(schema, ['Ngozi Obi', '08125550166']);
    const b = canonicalRow(schema, ['  NGOZI   OBI', '+234 812 555 0166']);
    expect(a).toBe(b);
    expect(a).toBe(`ngozi obi${FIELD_SEPARATOR}8125550166`);
  });

  it('rejects rows that do not fit the schema', () => {
    expect(() => canonicalRow(schema, ['only one'])).toThrow(/schema has 2 columns/);
  });
});
