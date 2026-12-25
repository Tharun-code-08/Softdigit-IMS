import * as XLSX from 'xlsx';
import { assertSafeXlsx } from './file-inspection';
import { readFirstSheet, shownNumber, tidy } from './first-sheet';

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
function packed(sheet: string, { sheetPath = 'xl/worksheets/sheet1.xml', texts, styles, state = 'visible', calc = '', link = '', extra = {} }: { sheetPath?: string; texts?: string; styles?: string; /** Of the sheet before. */ state?: string; calc?: string; /** One more link of the workbook. */ link?: string; extra?: Record<string, string> } = {}): Buffer {
  const zip = XLSX.CFB.utils.cfb_new();
  const parts: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/book2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
    'xl/book2.xml': `<x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="r"><x:sheets><x:sheet name="Chart" sheetId="4" r:id="rId9"/>${state === 'visible' ? '' : `<x:sheet name="Old" sheetId="1" state="${state}" r:id="rId1"/>`}<x:sheet name="People" sheetId="7" r:id='rId3'/><x:sheet name="Other" sheetId="1" r:id="rId1"/></x:sheets>${calc}</x:workbook>`,
    'xl/_rels/book2.xml.rels': `<Relationships><Relationship Id="rId9" Type="t/chartsheet" Target="chart.xml"/><Relationship Id="rId1" Type="t/worksheet" Target="other.xml"/><Relationship Id="rId3" Type="t/worksheet" Target="/${sheetPath}"/><Relationship Id="rId4" Type="t/sharedStrings" Target="texts.xml"/><Relationship Id="rId5" Type="t/styles" Target="styles.xml"/>${link}</Relationships>`,
    [sheetPath]: sheet, ...(texts ? { 'xl/texts.xml': texts } : {}), ...(styles ? { 'xl/styles.xml': styles } : {}), ...extra,
  };
  for (const [path, text] of Object.entries(parts)) XLSX.CFB.utils.cfb_add(zip, path, Buffer.from(text));
  return XLSX.CFB.write(zip, { fileType: 'zip', type: 'buffer', compression: true }) as Buffer;
}
const oneCell = (cell: string) => readFirstSheet(packed(rows(`<row r="1">${cell}</row>`)))[0]?.[0];
const rows = (content: string, after = '') => `<worksheet><sheetData>${content}</sheetData>${after}</worksheet>`;
const only = (cell: XLSX.CellObject, workbook?: Partial<XLSX.WorkBook>) => readFirstSheet(xlsx({ A1: cell }, workbook))[0]?.[0];

describe('the first sheet of a workbook', () => {
  it.each<[string, XLSX.CellObject, { kind: string; text: string; format?: string } | undefined]>([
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

  it.each([
    ['whose result is an empty text', '<c r="A1" t="str"><f>IF(B1="","",B1)</f><v/></c>', undefined],
    ['the same, written in another way', '<c r="A1" t="str"><f>IF(B1="","",B1)</f><v></v></c>', undefined],
    ['that nobody has worked out', '<c r="A1"><f>UPPER("a")</f><v></v></c>', { kind: 'broken', text: '' }],
    ['the same, written in another way', '<c r="A1"><f>UPPER("a")</f><v/></c>', { kind: 'broken', text: '' }],
    ['the same, without a value', '<c r="A1" t="str"><f>UPPER("a")</f></c>', { kind: 'broken', text: '' }],
    ['with a number', '<c r="A1"><f>1+1</f><v>2</v></c>', { kind: 'number', text: '2', format: 'General' }],
  ])('reads a formula %s', (_what, cell, read) => expect(oneCell(cell)).toEqual(read));

  it('takes no value of a formula that Excel has to work out first', () => {
    const cells = rows('<row r="1"><c r="A1"><f>"Priya"&amp;" Raman"</f><v>0</v></c><c r="B1"><v>0</v></c></row>');
    const kinds = (calc: string) => readFirstSheet(packed(cells, { calc }))[0].map((cell) => cell?.kind);
    expect(kinds('<x:calcPr calcId="124519" fullCalcOnLoad="1"/>')).toEqual(['broken', 'number']);
    expect(kinds('<x:calcPr calcId="124519"/>')).toEqual(['number', 'number']);
  });

  it('counts a cell with an empty value as empty', () => {
    const cells = ['s', 'b', 'd', 'n', 'str'].map((type) => `<c t="${type}"><v></v></c><c t="${type}"><v/></c>`).join('');
    expect(readFirstSheet(packed(rows(`<row r="1">${cells}<c t="b"><v>0</v></c></row>`)))[0].filter(Boolean)).toEqual([{ kind: 'text', text: 'FALSE' }]);
  });

  it('reads past the notes that a program wrote between the tags', () => {
    const note = '<!-- made by a <program> -->';
    const file = packed(`${note}${rows(`<row r="1">${note}<c r="A1" t="s"><v>0</v></c><c r="B1" t="str"><v>Pri${note}ya</v></c></row>`)}`, { texts: `<sst>${note}<si><t>Asha</t></si></sst>`, calc: note });
    expect(readFirstSheet(file)[0].map((cell) => cell?.text)).toEqual(['Asha', 'Priya']);
    expect(() => oneCell('<c r="A1"><v>1</v></c><!-- no end')).toThrow('could not be read');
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

  it('leaves a row empty that has nothing of its own', () => {
    const file = packed(rows('<row r="1"><c r="B1" t="str"><v>x</v></c></row><row r="4"><c r="A4" t="str"><v>y</v></c></row>', '<mergeCells><mergeCell ref="B1:B4"/></mergeCells>'));
    expect(readFirstSheet(file).map((row) => row.map((cell) => cell?.kind))).toEqual([[undefined, 'text'], [], [], ['text', 'merged']]);
  });

  it('leaves out merged cells whose corners are the wrong way round', () => {
    const file = packed(rows('<row r="1"><c r="B1" t="str"><v>x</v></c></row><row r="9999"><c r="A9999" t="str"><v>y</v></c></row>', `<mergeCells>${'<mergeCell ref="B1:A9999"/>'.repeat(5_000)}</mergeCells>`));
    expect(readFirstSheet(file).flat().filter(Boolean)).toHaveLength(2);
  });

  it('refuses a sheet that no list of people needs', () => {
    expect(() => readFirstSheet(packed(rows(`<row r="1">${'<c/>'.repeat(250_001)}</row>`)))).toThrow('far more cells than a list of people needs');
    expect(() => readFirstSheet(packed(rows('<row r="1"><c r="A1" t="str"><v>one</v></c></row>', `<mergeCells>${'<mergeCell ref="A1:GR1"/>'.repeat(1_300)}</mergeCells>`)))).toThrow('far more cells');
  });

  it('takes the same text for the same, however it was typed', () => {
    for (const text of ['Rene\u0301', 'Rene\u00ad\u0301', ' Ren\u00e9\u200b ']) expect(tidy(text)).toBe('Ren\u00e9');
  });

  it.each([
    ['attributes', () => packed(rows(`<row r="1"><c ${'a="" '.repeat(1_000_001)}/></row>`))],
    ['signs that are written in another way', () => packed(rows(''), { texts: `<sst>${`<si><t>${'&amp;'.repeat(79_000)}</t></si>`.repeat(13)}</sst>` })],
    ['cells far to the right', () => packed(rows(Array.from({ length: 5_100 }, (_, at) => `<row r="${at + 1}"><c r="GR${at + 1}"><v>1</v></c></row>`).join('')))],
    ['long texts', () => packed(rows(Array.from({ length: 410 }, (_, at) => `<row r="${at + 1}"><c t="s"><v>${at}</v></c></row>`).join('')), { texts: `<sst>${Array.from({ length: 410 }, (_, at) => `<si><t>${at}${'x'.repeat(4_900)}</t></si>`).join('')}</sst>` })],
  ])('refuses a workbook with far too many %s', (_what, file) => expect(() => readFirstSheet(file())).toThrow('far more cells'));

  it('still reads a full list with every letter written as its number', () => {
    const letters = '&#2965;'.repeat(40);
    const file = packed(rows(Array.from({ length: 501 }, (_, row) => `<row r="${row + 1}">${`<c t="str"><v>${letters}</v></c>`.repeat(22)}</row>`).join('')));
    expect(readFirstSheet(file)[500][21]).toEqual({ kind: 'text', text: '\u0b95'.repeat(40) });
  });

  it('refuses what it cannot read as a whole', () => {
    expect(() => readFirstSheet(packed(rows(''), { link: `<Relationship Id="rId7" Type="t/theme" Target="${'a/'.repeat(501)}"/>` }))).toThrow('could not be read');
    expect(() => readFirstSheet(packed(rows('<row r="1"><c r="A1" t="s"><v>5</v></c></row>')))).toThrow('could not be read');
    expect(() => readFirstSheet(packed(rows('<row r="1"><c r="A1" t="str"><v>a\0b</v></c></row>')))).toThrow('could not be read');
  });

  it.each([
    ['a tag that never ends', '<c r="A1"><v>1</v'],
    ['tags that do not belong together', '<c r="A1"><v>1</c></v>'],
    ['a tag within a text', '<c r="A1" t="str"><v>a<b</v></c>'],
    ['a section that no usual program writes', '<c r="A1" t="str"><v><![CDATA[a]]></v></c>'],
    ['more text than a cell of Excel holds', `<c r="A1" t="str"><v>${'x'.repeat(400_001)}</v></c>`],
    ['a row that is no whole number', '</row><row r="2.5"><c><v>1</v></c>'],
    ['a place that no sheet has', '<c r="A1048577"><v>1</v></c>'],
    ['a kind of cell that nobody knows', '<c r="A1" t="x"><v>1</v></c>'],
  ])('refuses %s', (_what, cell) => expect(() => oneCell(cell)).toThrow('could not be read'));

  it('says which cell holds too much text', () => {
    expect(oneCell(`<c r="A1" t="str"><v>${'x'.repeat(5_000)}</v></c>`)?.text).toHaveLength(5_000);
    expect(() => oneCell(`<c r="B7" t="str"><v>${'x'.repeat(5_001)}</v></c>`)).toThrow('Cell B7 holds more text than any column takes. Shorten it.');
    for (const between of ['', '\u00ad']) expect(() => oneCell(`<c r="B7" t="str"><v>a${`\u0301${between}`.repeat(30)}</v></c>`)).toThrow('Cell B7 holds more text');
    expect(oneCell(`<c r="A1" t="str"><v>a${'\u0301'.repeat(29)}</v></c>`)).toBeDefined();
  });

  it.each([['hidden'], ['veryHidden']])('leaves out a %s sheet in front', (state) => {
    const file = packed(rows('<row r="1"><c r="A1" t="str"><v>New</v></c></row>'), { state, extra: { 'xl/other.xml': rows('<row r="1"><c r="A1" t="str"><v>Old</v></c></row>') } });
    expect(readFirstSheet(file)).toEqual([[{ kind: 'text', text: 'New' }]]);
  });

  it('counts empty texts, and leaves out how a text is spoken', () => {
    const texts = '<x:sst xmlns:x="m"><x:si><x:t>Asha</x:t></x:si><x:si/><x:si><x:t/></x:si><x:si><x:t>Bala</x:t><x:rPh sb="0" eb="1"><x:t>baa</x:t></x:rPh></x:si></x:sst>';
    const cells = [0, 1, 2, 3].map((at) => `<x:c t="s"><x:v>${at}</x:v></x:c>`).join('');
    const file = packed(`<x:worksheet xmlns:x="m"><x:sheetData><x:row>${cells}</x:row></x:sheetData></x:worksheet>`, { texts });
    expect(readFirstSheet(file)[0].map((cell) => cell?.text)).toEqual(['Asha', undefined, undefined, 'Bala']);
  });

  it('takes the place after the last one where none is written', () => {
    const file = packed(rows('<row><c t="str"><v>a</v></c><c r="C1" t="str"><v>c</v></c><c t="str"><v>d</v></c></row><row r="3"><c t="str"><v>e</v></c></row><row><c t="str"><v>f</v></c></row>'));
    expect(readFirstSheet(file).map((row) => row.map((cell) => cell?.text))).toEqual([['a', undefined, 'c', 'd'], [], ['e'], ['f']]);
  });

  it.each([
    ['Ren&#233;', 'René'], ['&#x92A;&#x94D;&#x930;&#x93F;&#x92F;&#x93E;', 'प्रिया'], ['&#2950;னந்த்', 'ஆனந்த்'], ['a &amp;lt; b', 'a &lt; b'], ['&quot;R&amp;D&quot; &lt;1&gt;', '"R&D" <1>'],
    ['line one_x000D_\nline two', 'line one\nline two'], ['_x005F_x0041_', '_x0041_'], ['_x00e9_ and _x00E9_', 'é and é'], ['EMP_X0041_A', 'EMP_X0041_A'],
  ])('reads %s once, in every kind of text', (written, text) => {
    const file = packed(rows(`<row r="1"><c r="A1" t="str"><v>${written}</v></c><c r="B1" t="inlineStr"><is><t>${written}</t></is></c><c r="C1" t="s"><v>0</v></c></row>`), { texts: `<sst><si><t xml:space="preserve">${written}</t></si></sst>` });
    expect(readFirstSheet(file)).toEqual([[{ kind: 'text', text }, { kind: 'text', text }, { kind: 'text', text }]]);
  });

  it('calls a text broken when a letter of it was lost', () => {
    expect(oneCell('<c r="A1" t="str"><v>Ren\ufffd</v></c>')).toEqual({ kind: 'broken', text: '' });
    expect(oneCell('<c r="A1" t="str"><v>Ren&#1114112;</v></c>')).toEqual({ kind: 'broken', text: '' });
  });

  it('knows the days and the numbers that a file names only by a number', () => {
    const styles = '<styleSheet><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="3"/><xf numFmtId="49"/><xf numFmtId="99"/></cellXfs></styleSheet>';
    const file = packed(rows(`<row r="1">${[0, 1, 2, 3, 4].map((style) => `<c s="${style}"><v>46367</v></c>`).join('')}<c t="d"><v>2026-12-11T00:00:00</v></c><c><v>1.5E3</v></c><c><v>many</v></c></row>`), { styles });
    expect(readFirstSheet(file)[0].map((cell) => cell && [cell.kind, cell.text, cell.format])).toEqual([
      ['number', '46367', 'General'], ['day', '2026-12-11', undefined], ['number', '46367', '#,##0'], ['number', '46367', '@'], ['number', '46367', 'General'],
      ['day', '2026-12-11', undefined], ['number', '1500', 'General'], ['broken', '', undefined],
    ]);
  });

  it.each([['7', '"EMP"000', 'EMP007'], ['7', '0000', '0007'], ['1007', '#,##0', '1,007'], ['1007', 'General', '1007'], ['1007', '0', '1007'], ['1007', '@', '1007'], ['7', '[$-4009]0', '7'], ['7', '[$-en-US]General', '7'], ['7', '[$-409]000', '007'], ['7', '[$₹-4009]0', '₹7'], ['7', `${'0'.repeat(256)}`, '7']])('shows %s with the format %s as %s', (text, format, shown) => {
    expect(shownNumber({ kind: 'number', text, format })).toBe(shown);
  });
});
