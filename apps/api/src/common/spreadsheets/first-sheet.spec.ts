import * as XLSX from 'xlsx';
import { assertSafeXlsx } from './file-inspection';
import { readFirstSheet, shownNumber } from './first-sheet';

/** A file with these cells in its first sheet, by address. */
function xlsx(cells: Record<string, XLSX.CellObject>, workbook: Partial<XLSX.WorkBook> = {}): Buffer {
  const at = Object.keys(cells).map((address) => XLSX.utils.decode_cell(address));
  const last = { r: Math.max(...at.map(({ r }) => r)), c: Math.max(...at.map(({ c }) => c)) };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, { '!ref': XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: last }), ...cells }, 'First');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['another sheet']]), 'Second');
  return XLSX.write(Object.assign(book, workbook), { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}
/** The same, with the parts of the workbook written by hand: Excel writes some that the library never does. */
function packed(sheet: string, { sheetPath = 'xl/worksheets/sheet1.xml', texts, styles, extra = {} }: { sheetPath?: string; texts?: string; styles?: string; extra?: Record<string, string> } = {}): Buffer {
  const zip = XLSX.CFB.utils.cfb_new();
  const parts: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/book2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
    'xl/book2.xml': `<x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="r"><x:sheets><x:sheet name="Chart" sheetId="4" r:id="rId9"/><x:sheet name="People" sheetId="7" r:id='rId3'/><x:sheet name="Other" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>`,
    'xl/_rels/book2.xml.rels': `<Relationships><Relationship Id="rId9" Type="t/chartsheet" Target="chart.xml"/><Relationship Id="rId1" Type="t/worksheet" Target="other.xml"/><Relationship Id="rId3" Type="t/worksheet" Target="/${sheetPath}"/><Relationship Id="rId4" Type="t/sharedStrings" Target="texts.xml"/><Relationship Id="rId5" Type="t/styles" Target="styles.xml"/></Relationships>`,
    [sheetPath]: sheet, ...(texts ? { 'xl/texts.xml': texts } : {}), ...(styles ? { 'xl/styles.xml': styles } : {}), ...extra,
  };
  for (const [path, text] of Object.entries(parts)) XLSX.CFB.utils.cfb_add(zip, path, Buffer.from(text));
  return XLSX.CFB.write(zip, { fileType: 'zip', type: 'buffer', compression: true }) as Buffer;
}
const rows = (content: string, after = '') => `<worksheet><sheetData>${content}</sheetData>${after}</worksheet>`;
const only = (cell: XLSX.CellObject, workbook?: Partial<XLSX.WorkBook>) => readFirstSheet(xlsx({ A1: cell }, workbook))[0]?.[0];

describe('the first sheet of a workbook', () => {
  it.each<[string, XLSX.CellObject, { kind: string; text: string } | undefined]>([
    ['text', { t: 's', v: 'Priya' }, { kind: 'text', text: 'Priya' }],
    ['digits typed as text', { t: 's', v: '0142' }, { kind: 'text', text: '0142' }],
    ['a number by its value, not by its look', { t: 'n', v: 123412341234, z: '0.00E+00' }, { kind: 'number', text: '123412341234', format: '0.00E+00' }],
    ['a number with separators', { t: 'n', v: 9000000142, z: '#,##0' }, { kind: 'number', text: '9000000142', format: '#,##0' }],
    ['a day', { t: 'n', v: 46367, z: 'dd/mm/yyyy' }, { kind: 'day', text: '2026-12-11' }],
    ['a day with its time', { t: 'n', v: 46367.75, z: 'dd/mm/yyyy hh:mm' }, { kind: 'day', text: '2026-12-11' }],
    ['an error', { t: 'e', v: 42 }, { kind: 'broken', text: '' }],
    ['a formula with its value', { t: 'n', v: 5, f: '2+3' }, { kind: 'number', text: '5', format: 'General' }],
    ['a formula that was never worked out', { t: 'z', f: 'B9' }, { kind: 'broken', text: '' }],
    ['yes or no', { t: 'b', v: true }, { kind: 'text', text: 'TRUE' }],
    ['nothing but spaces', { t: 's', v: ' \u00a0 ' }, undefined],
    ['an empty cell with a style', { t: 'z', z: '@' }, undefined],
    ['text with signs that nobody sees', { t: 's', v: '\u202e Priya\u200b\tRaman\r\nChennai ' }, { kind: 'text', text: 'Priya Raman\nChennai' }],
    ['the joiners of Indian scripts', { t: 's', v: 'ക്‍ഷ' }, { kind: 'text', text: 'ക്‍ഷ' }],
  ])('reads %s', (_what, cell, read) => expect(only(cell)).toEqual(read));

  it('knows workbooks that count the days from 1904', () => {
    expect(only({ t: 'n', v: 44905, z: 'dd/mm/yyyy' }, { Workbook: { WBProps: { date1904: true } } })).toEqual({ kind: 'day', text: '2026-12-11' });
  });

  it('keeps the place of every cell', () => {
    const sheet = readFirstSheet(xlsx({ B2: { t: 's', v: 'x' }, C4: { t: 's', v: 'y' } }));
    expect(sheet.map((row) => row.flatMap((cell, at) => (cell ? [[at, cell.text]] : [])))).toEqual([[], [[1, 'x']], [], [[2, 'y']]]);
  });

  it('refuses cells far to the right', () => {
    expect(() => readFirstSheet(xlsx({ A1: { t: 's', v: 'x' }, XFD9: { t: 's', v: 'y' } }))).toThrow('to the right of column GR');
  });

  it('lets coloured cells without a value stand anywhere', () => {
    expect(readFirstSheet(xlsx({ A1: { t: 's', v: 'x' }, XFD9: { t: 'z', z: '@' } }))[0]).toEqual([{ kind: 'text', text: 'x' }]);
  });

  it('reads a workbook as Excel and other programs write it', () => {
    const texts = '<sst><si><t>Priya</t></si><si><r><t>Raman </t></r><r><rPr><b/></rPr><t>&amp; Sons</t></r></si><si><t>ஆனந்த்</t></si></sst>';
    const styles = '<styleSheet><numFmts count="1"><numFmt numFmtId="170" formatCode="&quot;EMP&quot;000"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/></cellXfs></styleSheet>';
    const file = packed(rows('<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" s="1"><v>7</v></c><c r="E1" t="inlineStr"><is><t>typed</t></is></c></row>'), { texts, styles });
    assertSafeXlsx(file);
    expect(readFirstSheet(file)).toEqual([[
      { kind: 'text', text: 'Priya' }, { kind: 'text', text: 'Raman & Sons' }, { kind: 'text', text: 'ஆனந்த்' }, { kind: 'number', text: '7', format: '"EMP"000' }, { kind: 'text', text: 'typed' },
    ]]);
  });

  it('takes the values of formulas, whatever stands in them', () => {
    const formula = `<f t="shared" ref="A1:A3" si="0">"${'x'.repeat(2000)}"&amp;B1</f>`;
    const file = packed(rows(`<row r="1"><c r="A1" t="str">${formula}<v>one</v></c></row><row r="2"><c r="A2" t="str"><f t="shared" si="0"/><v>two</v></c></row><row r="3"><c r="A3"><f t="shared" si="0"/></c><c r="B3"><f t="array" ref="B3:B9">SUM(1)</f><v>1</v></c></row>`));
    expect(readFirstSheet(file).map((row) => row.map((cell) => cell && [cell.kind, cell.text]))).toEqual([[['text', 'one']], [['text', 'two']], [['broken', ''], ['number', '1']]]);
  });

  it('leaves out links, comments and pictures', () => {
    const file = packed(rows('<row r="1"><c r="A1" t="str"><v>one</v></c></row>', '<hyperlinks><hyperlink ref="A1:XFD9999" location="B1"/></hyperlinks>'), {
      extra: {
        'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments1.xml"/></Relationships>',
        'xl/comments1.xml': '<comments><authors><author>A</author></authors><commentList><comment ref="C9" authorId="0"><text><t>Look</t></text></comment></commentList></comments>',
      },
    });
    expect(readFirstSheet(file)).toEqual([[{ kind: 'text', text: 'one' }]]);
  });

  it('marks what lies under a merged cell with a value', () => {
    const cells = '<row r="1"><c r="A1" t="str"><v>Sales</v></c><c r="B1" t="str"><v>x</v></c></row><row r="2"><c r="A2"/><c r="B2" t="str"><v>y</v></c></row><row r="3"><c r="B3" t="str"><v>z</v></c></row>';
    const file = packed(rows(cells, '<mergeCells count="2"><mergeCell ref="A1:A9"/><mergeCell ref="D1:E3"/></mergeCells>'));
    expect(readFirstSheet(file).map((row) => Array.from(row, (cell) => cell?.kind))).toEqual([['text', 'text'], ['merged', 'text'], ['merged', 'text']]);
  });

  it('refuses a sheet that no list of people needs', () => {
    expect(() => readFirstSheet(packed(rows(`<row r="1">${'<c/>'.repeat(250_001)}</row>`)))).toThrow('far more cells than a list of people needs');
    expect(() => readFirstSheet(packed(rows('<row r="1"><c r="A1" t="str"><v>one</v></c></row>', `<mergeCells>${'<mergeCell ref="A1:GR1"/>'.repeat(1_300)}</mergeCells>`)))).toThrow('far more cells');
  });

  it('refuses what it cannot read as a whole', () => {
    expect(() => readFirstSheet(packed(rows('<row r="1"><c r="A1" t="s"><v>5</v></c></row>')))).toThrow('could not be read');
    expect(() => readFirstSheet(packed(rows('<row r="1"><c r="A1" t="str"><v>a\0b</v></c></row>')))).toThrow('could not be read');
    expect(() => readFirstSheet(packed(rows(`<row r="1"><c r="A1" t="str"><v>${'x'.repeat(32_768)}</v></c></row>`)))).toThrow('could not be read');
  });

  it.each([['7', '"EMP"000', 'EMP007'], ['7', '0000', '0007'], ['1007', '#,##0', '1,007'], ['1007', 'General', '1007'], ['1007', '0', '1007'], ['1007', '@', '1007']])('shows %s with the format %s as %s', (text, format, shown) => {
    expect(shownNumber({ kind: 'number', text, format })).toBe(shown);
  });
});
