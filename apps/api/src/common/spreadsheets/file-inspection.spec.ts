import * as XLSX from 'xlsx';
import { assertSafeXlsx, readFirstSheet } from './file-inspection';

/** A file with these cells in its first sheet, by address. */
function xlsx(cells: Record<string, XLSX.CellObject>, workbook: Partial<XLSX.WorkBook> = {}): Buffer {
  const at = Object.keys(cells).map((address) => XLSX.utils.decode_cell(address));
  const last = { r: Math.max(...at.map(({ r }) => r)), c: Math.max(...at.map(({ c }) => c)) };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, { '!ref': XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: last }), ...cells }, 'First');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['another sheet']]), 'Second');
  return XLSX.write(Object.assign(book, workbook), { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}
const only = (cell: XLSX.CellObject, workbook?: Partial<XLSX.WorkBook>) => readFirstSheet(xlsx({ A1: cell }, workbook))[0]?.[0];

describe('the first sheet of a workbook', () => {
  it.each<[string, XLSX.CellObject, { kind: string; text: string } | undefined]>([
    ['text', { t: 's', v: 'Priya' }, { kind: 'text', text: 'Priya' }],
    ['digits typed as text', { t: 's', v: '0142' }, { kind: 'text', text: '0142' }],
    ['a number by its value, not by its look', { t: 'n', v: 123412341234, z: '0.00E+00' }, { kind: 'number', text: '123412341234' }],
    ['a number with separators', { t: 'n', v: 9000000142, z: '#,##0' }, { kind: 'number', text: '9000000142' }],
    ['a day', { t: 'n', v: 46367, z: 'dd/mm/yyyy' }, { kind: 'day', text: '2026-12-11' }],
    ['a day with its time', { t: 'n', v: 46367.75, z: 'dd/mm/yyyy hh:mm' }, { kind: 'day', text: '2026-12-11' }],
    ['an error', { t: 'e', v: 42 }, { kind: 'broken', text: '' }],
    ['a formula with its value', { t: 'n', v: 5, f: '2+3' }, { kind: 'number', text: '5' }],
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

  it('lets a caller allow less than the usual size', () => {
    const file = xlsx(Object.fromEntries(Array.from({ length: 2000 }, (_, at) => [`A${at + 1}`, { t: 's', v: `Person ${at}` }] as const)));
    expect(() => assertSafeXlsx(file)).not.toThrow();
    expect(() => assertSafeXlsx(file, 10_000)).toThrow('expands to far more data');
  });
});
