import * as XLSX from 'xlsx';
import { MOST_PEOPLE, textSheet } from '../../common/spreadsheets/list-file';
import { APPRENTICE, columnsFor, EMPLOYMENT_TYPES, GENDER_WORDS, LEGAL_GROUPS, RELATIVES } from './import-columns';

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
  XLSX.utils.book_append_sheet(book, textSheet(people, MOST_PEOPLE + 1), 'Employees');
  XLSX.utils.book_append_sheet(book, textSheet(allowed.map(([name, words]) => [name, ...words])), 'Shops and departments');
  XLSX.utils.book_append_sheet(book, textSheet([['Column', ...columns.map(({ name }) => name)], ['What to type', ...columns.map(({ about }) => about)]]), 'How to');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}
