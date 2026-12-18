import { describe, expect, it } from 'vitest';
import {
  applyCase,
  detectAmountFormat,
  detectCase,
  detectDateFormat,
  fillShape,
  formatAmount,
  formatDate,
  normalizeValue,
  shapeOf,
} from '../src/index.js';

describe('letter case', () => {
  it('detects and applies case styles', () => {
    expect(detectCase('Ngozi Obi')).toBe('title');
    expect(detectCase('NGOZI OBI')).toBe('upper');
    expect(detectCase('ngozi obi')).toBe('lower');
    expect(detectCase('ngozi Obi')).toBe('mixed');
    expect(applyCase('chioma eze-nwosu', 'title')).toBe('Chioma Eze-Nwosu');
    expect(applyCase("sean o'brien", 'title')).toBe("Sean O'Brien");
    expect(applyCase('Ngozi', 'upper')).toBe('NGOZI');
  });
});

describe('dates', () => {
  const samples: [string, boolean, string][] = [
    ['2024-04-03', true, '2025-11-09'],
    ['2024/04/03', true, '2025/11/09'],
    ['03/04/2024', true, '09/11/2025'],
    ['04/03/2024', false, '11/09/2025'],
    ['3.4.24', true, '9.11.25'],
    ['25/12/2024', false, '09/11/2025'],
    ['3 Apr 2024', true, '9 Nov 2025'],
    ['3 April 2024', true, '9 November 2025'],
    ['Apr 3, 2024', true, 'Nov 9, 2025'],
    ['April 3 2024', true, 'November 9 2025'],
  ];

  for (const [sample, dayFirst, expected] of samples) {
    it(`writes in the style of ${sample}`, () => {
      const format = detectDateFormat(sample, dayFirst);
      expect(format).toBeDefined();
      const written = formatDate('2025-11-09', format!);
      expect(written).toBe(expected);
      const readDayFirst = format!.type === 'mdy' ? false : true;
      expect(normalizeValue('date', written, { dayFirst: readDayFirst })).toBe('2025-11-09');
    });
  }

  it('rejects values that are not dates', () => {
    expect(detectDateFormat('yesterday')).toBeUndefined();
    expect(() => formatDate('9/11/2025', { type: 'ymd', sep: '-' })).toThrow(/ISO/);
  });
});

describe('amounts', () => {
  const samples: [string, number, string][] = [
    ['₦12,500.00', 8040.5, '₦8,040.50'],
    ['1.250,75', 8040.5, '8.040,50'],
    ['$315.5', 99.25, '$99.3'],
    ['8,040', 1234, '1,234'],
    ['12,5', 3.25, '3,3'],
    ['12 500,00 €', 1234.5, '1 234,50 €'],
    ['0', 42, '42'],
    ['-40.00', -12, '-12.00'],
  ];

  for (const [sample, value, expected] of samples) {
    it(`writes in the style of ${sample}`, () => {
      const format = detectAmountFormat(sample);
      expect(format).toBeDefined();
      const written = formatAmount(value, format!);
      expect(written).toBe(expected);
      const rounded = Number(value.toFixed(format!.decimals));
      expect(normalizeValue('amount', written)).toBe(rounded.toFixed(2));
    });
  }

  it('rejects values that are not amounts', () => {
    expect(detectAmountFormat('n/a')).toBeUndefined();
  });
});

describe('shapes', () => {
  it('masks values and fills templates', () => {
    expect(shapeOf('+234 803 555 0142')).toBe('+999 999 999 9999');
    expect(shapeOf('AC-0042-xy')).toBe('AA-9999-aa');
    expect(fillShape('+999 99', ['2', '3', '4', '8', '0'])).toBe('+234 80');
    expect(() => fillShape('99', ['1'])).toThrow(/not enough/);
    expect(() => fillShape('9', ['1', '2'])).toThrow(/too many/);
  });
});
