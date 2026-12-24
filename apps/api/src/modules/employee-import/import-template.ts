import * as XLSX from 'xlsx';
import { APPRENTICE, columnsFor, EMPLOYMENT_TYPES, GENDER_WORDS, LEGAL_GROUPS, MOST_PEOPLE, RELATIVES } from './import-columns';

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The file to fill in: the columns with an example, the words that are allowed at this company, and what each column takes. */
export function importTemplate({ mayPrivate, shops, departments }: { mayPrivate: boolean; shops: string[]; departments: string[] }): Buffer {
  const columns = columnsFor(mayPrivate);
  const examples: Record<string, string> = { Shop: shops[0] ?? '', Department: departments[0] ?? 'Sales' };
  const people = columns.map(({ name, example }) => [name, examples[name] ?? example]);
  const allowed: [string, string[]][] = [
    ['Shop', shops], ['Department', departments],
    ...Object.entries({ 'Father or husband': RELATIVES, Gender: GENDER_WORDS, 'Employment type': EMPLOYMENT_TYPES, 'Legal group': LEGAL_GROUPS, Apprentice: APPRENTICE }).map(([name, words]): [string, string[]] => [name, Object.keys(words)]),
  ];
  const book = XLSX.utils.book_new();
  // Text cells down to the last row, or Excel makes numbers and dates of what is typed.
  XLSX.utils.book_append_sheet(book, sheetOf(people, MOST_PEOPLE + 1), 'Employees');
  XLSX.utils.book_append_sheet(book, sheetOf(allowed.map(([name, words]) => [name, ...words])), 'Shops and departments');
  XLSX.utils.book_append_sheet(book, sheetOf([['Column', ...columns.map(({ name }) => name)], ['What to type', ...columns.map(({ about }) => about)]]), 'How to');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}

/** `columns`: the header and the values below it. Every cell is text, so nothing in it can be a formula. */
function sheetOf(columns: string[][], rows = Math.max(...columns.map((column) => column.length))): XLSX.WorkSheet {
  const sheet: XLSX.WorkSheet = { '!ref': XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows - 1, c: columns.length - 1 } }) };
  columns.forEach((column, c) => {
    for (let r = 0; r < rows; r += 1) sheet[XLSX.utils.encode_cell({ r, c })] = column[r] ? { t: 's', v: column[r], z: '@' } : { t: 'z', z: '@' };
  });
  sheet['!cols'] = columns.map((column) => ({ wch: Math.min(60, Math.max(...column.map((text) => text.length)) + 2) }));
  return sheet;
}
