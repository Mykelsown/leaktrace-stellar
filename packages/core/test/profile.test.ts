import { describe, expect, it } from 'vitest';
import {
  detectKind,
  headerKindHint,
  maskProfile,
  normalizeHeader,
  profileDataset,
  schemaOf,
} from '../src/index.js';
import { customers } from './fixtures/customers.js';

describe('header hints', () => {
  it('normalizes headers', () => {
    expect(normalizeHeader(' E-Mail_Adresse ')).toBe('e mail adresse');
    expect(normalizeHeader('Teléfono')).toBe('telefono');
    expect(normalizeHeader('phone2')).toBe('phone 2');
  });

  it('reads renamed, translated and abbreviated headers', () => {
    const cases: [string, string | undefined][] = [
      ['Full Name', 'name'],
      ['Nombre', 'name'],
      ['cust nm', 'name'],
      ['Teléfono', 'phone'],
      ['Tel', 'phone'],
      ['MSISDN', 'phone'],
      ['Mobile No', 'phone'],
      ['Correo', 'email'],
      ['E-mail address', 'email'],
      ['Customer ID', 'id'],
      ['Ref', 'id'],
      ['Date Joined', 'date'],
      ['Fecha de alta', 'date'],
      ['DOB', 'date'],
      ['Monthly Spend', 'amount'],
      ['Monto', 'amount'],
      ['Plan', 'category'],
      ['Tier', 'category'],
      ['Ciudad', 'text'],
      ['column_7', undefined],
      ['', undefined],
    ];
    for (const [header, kind] of cases)
      expect([header, headerKindHint(header)]).toEqual([header, kind]);
  });
});

describe('detectKind', () => {
  it('relies on values when headers say nothing', () => {
    expect(detectKind('c1', ['a@b.co', 'x.y@z.ng'])).toBe('email');
    expect(detectKind('c2', ['0803 555 0142', '+234 805 555 0198'])).toBe('phone');
    expect(detectKind('c3', ['2024-01-03', '2023-11-19'])).toBe('date');
    expect(detectKind('c4', ['12,500.00', '8,040.50', '99.00'])).toBe('amount');
    expect(detectKind('c5', ['NGN 12,500', 'NGN 400'])).toBe('amount');
    expect(detectKind('c6', ['AC-0001', 'AC-0002', 'AC-0003', 'AC-0004'])).toBe('id');
    expect(detectKind('c7', ['Ngozi Obi', 'Tunde Bakare', 'Emeka Eze'])).toBe('name');
    expect(detectKind('c8', ['red', 'blue', 'red', 'blue'])).toBe('category');
  });

  it('ignores a header hint the values do not support', () => {
    expect(detectKind('Phone', ['n/a', 'unknown', 'none', 'n/a', 'x'])).not.toBe('phone');
  });
});

describe('profileDataset', () => {
  const rows = customers(300);
  const profile = profileDataset(rows);
  const column = (name: string) => profile.columns.find((c) => c.header === name)!;

  it('finds every column kind of the customer file', () => {
    expect(profile.rowCount).toBe(300);
    expect(profile.columns.map((c) => c.kind)).toEqual([
      'name',
      'phone',
      'email',
      'date',
      'category',
      'amount',
      'id',
      'category',
    ]);
    expect(schemaOf(profile)[3]).toEqual({ kind: 'date', options: { dayFirst: true } });
  });

  it('captures formats and ranges', () => {
    const date = column('Date Joined').date!;
    expect(date.format).toEqual({ type: 'dmy', sep: '/', year: 4, pad: true });
    expect(date.min >= '2019-01-01' && date.max <= '2025-12-31').toBe(true);

    const amount = column('Monthly Spend').amount!;
    expect(amount.format).toEqual({
      prefix: '₦',
      suffix: '',
      group: ',',
      decimal: '.',
      decimals: 2,
    });
    expect(amount.min).toBeGreaterThanOrEqual(2000);
    expect(amount.max).toBeLessThanOrEqual(90000.5);

    const phone = column('Phone').phone!;
    expect(phone.patterns[0]!.value.shape).toBe('+999 999 999 9999');
    expect(phone.patterns.every((p) => p.value.prefix.startsWith('234'))).toBe(true);

    const email = column('Email').email!;
    expect(email.styles[0]!.value).toBe('first.last');
    expect(email.domains.map((d) => d.value)).toContain('mailbox.ng');
    expect(email.digitSuffixRate).toBeGreaterThan(0.1);

    const name = column('Full Name').name!;
    expect(name.words).toBe(2);
    expect(name.first).toContain('Adaeze');
    expect(name.last).toContain('Okafor');
    expect(column('Full Name').caseStyle).toBe('title');

    expect(
      column('Plan')
        .category!.values.map((v) => v.value)
        .sort(),
    ).toEqual(['Bronze', 'Gold', 'Platinum', 'Silver']);
    expect(column('Customer ID').id!.shapes[0]!.value).toBe('AAA-999999');
  });

  it('reads month-first dates when values show it', () => {
    const p = profileDataset([['Signup'], ['12/25/2024'], ['01/30/2023'], ['02/03/2022']]);
    expect(p.columns[0]!.options).toEqual({ dayFirst: false });
    expect(p.columns[0]!.date!.format).toMatchObject({ type: 'mdy' });
  });

  it('masks real values for sharing', () => {
    const masked = JSON.stringify(maskProfile(profile));
    for (const real of ['Okafor', 'mailbox', 'Gold', 'Lagos', 'CUS-', '234']) {
      expect(masked).not.toContain(real);
    }
    expect(masked).toContain('Full Name');
  });

  it('rejects files without a header, without rows or with ragged rows', () => {
    expect(() => profileDataset([])).toThrow(/header/);
    expect(() => profileDataset([['a']])).toThrow(/data rows/);
    expect(() => profileDataset([['a', 'b'], ['1']])).toThrow(/2 columns/);
  });
});
