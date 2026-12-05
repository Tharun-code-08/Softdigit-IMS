import { csvCell } from './platform-audit-reader.service';

describe('csvCell', () => {
  it('quotes and doubles quotes', () => {
    expect(csvCell('a "b" c')).toBe('"a ""b"" c"');
  });

  it('neutralises text a spreadsheet would run as a formula', () => {
    for (const lead of ['=', '+', '-', '@', '\t', '\r']) expect(csvCell(`${lead}SUM(A1)`)).toBe(`"'${lead}SUM(A1)"`);
    expect(csvCell('plain')).toBe('"plain"');
  });
});
