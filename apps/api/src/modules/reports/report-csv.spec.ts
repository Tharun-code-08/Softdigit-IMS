import { reportCsvCell } from './report-csv';

describe('report CSV', () => {
  it('escapes delimiters, quotes and newlines', () => {
    expect(reportCsvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
  });
  it.each(['=HYPERLINK("x")', '+SUM(1)', '-cmd', '@SUM(1)', '  =1'])('neutralizes text formulas: %s', (text) => {
    expect(reportCsvCell(text).startsWith('"\'')).toBe(true);
  });
  it('preserves numeric negative amounts', () => {
    expect(reportCsvCell(-12.5)).toBe('"-12.5"');
  });
});
