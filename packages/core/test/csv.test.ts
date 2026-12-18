import { describe, expect, it } from 'vitest';
import { CsvError, detectDelimiter, parseCsv, writeCsv } from '../src/index.js';

describe('parseCsv', () => {
  it('reads quoted fields, escaped quotes and embedded newlines', () => {
    const text = 'name,note\r\n"Obi, Ngozi","said ""hi""\nthen left"\r\nTunde,ok\r\n';
    expect(parseCsv(text)).toEqual([
      ['name', 'note'],
      ['Obi, Ngozi', 'said "hi"\nthen left'],
      ['Tunde', 'ok'],
    ]);
  });

  it('strips a byte-order mark, skips blank lines and keeps empty fields', () => {
    expect(parseCsv('\uFEFFa,b\n\n1,\n,2')).toEqual([
      ['a', 'b'],
      ['1', ''],
      ['', '2'],
    ]);
  });

  it('rejects an unterminated quote', () => {
    expect(() => parseCsv('a,"b\n1,2')).toThrow(CsvError);
  });
});

describe('detectDelimiter', () => {
  it('finds semicolons, tabs and pipes', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\n1\t2')).toBe('\t');
    expect(detectDelimiter('a|b\n1|2')).toBe('|');
    expect(detectDelimiter('a,b\n1,2')).toBe(',');
  });

  it('ignores delimiters inside quotes', () => {
    expect(detectDelimiter('"a;b",c\n"1;2",3')).toBe(',');
  });

  it('parses with the detected delimiter', () => {
    expect(parseCsv('a;b\n1;2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
});

describe('writeCsv', () => {
  it('round-trips values that need quoting', () => {
    const rows = [
      ['name', 'note'],
      ['Obi, Ngozi', 'said "hi"'],
      [' padded ', 'line\nbreak'],
    ];
    expect(parseCsv(writeCsv(rows))).toEqual(rows);
  });
});
