import { describe, expect, it } from 'vitest';
import { toCsv } from './csv';

describe('toCsv', () => {
  const columns = [{ header: 'Value', value: (row: { v: string | number | null }) => row.v }];
  const cells = (...values: (string | number | null)[]) => toCsv(values.map((v) => ({ v })), columns).split('\r\n').slice(1);

  it('neutralises cells a spreadsheet would run as formulas', () => {
    expect(cells('=HYPERLINK("http://x")', '+1+1', '@SUM(A1)', '-cmd')).toEqual(['"\'=HYPERLINK(""http://x"")"', "'+1+1", "'@SUM(A1)", "'-cmd"]);
  });

  it('leaves numbers, negative amounts and empty cells alone', () => {
    expect(cells(-5, '-12.50', 'Acme', null)).toEqual(['-5', '-12.50', 'Acme', '']);
  });

  it('keeps commas and several lines in one cell, and starts with the mark for Excel', () => {
    expect(toCsv([{ v: 'Rao, Asha\nCashier' }], columns)).toBe('\uFEFFValue\r\n"Rao, Asha\nCashier"');
    expect(toCsv([], columns)).toBe('\uFEFFValue');
  });
});
