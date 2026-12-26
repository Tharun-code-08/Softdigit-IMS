import * as XLSX from 'xlsx';
import { textSheet } from '../../../common/spreadsheets/list-file';
import { totalsColumns } from './totals-span';

/** The import keeps what is saved where a cell is empty, so the file says that first. */
function aboutCell({ field, about, empty }: ReturnType<typeof totalsColumns>[number]): string {
  if (!field) return about;
  if (field === 'incomeTax') return `${about} An empty cell leaves what is saved, and is 0 when nothing is.`;
  return [about, empty, 'An empty cell leaves what is saved.'].filter(Boolean).join(' ');
}

/** The file to fill in: the people by number and name, and never what is saved about them, because nobody would hear of such a copy. */
export function totalsTemplate(firstMonth: Date, people: readonly { employeeCode: string; name: string }[]): Buffer {
  const columns = totalsColumns(firstMonth);
  const [codes, names] = [people.map(({ employeeCode }) => employeeCode), people.map(({ name }) => name)];
  const list = columns.map(({ name }, at) => [name, ...(at === 0 ? codes : at === 1 ? names : [])]);
  const about = [['Column', ...columns.map(({ name }) => name)], ['What to type', ...columns.map(aboutCell)]];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, textSheet(list), 'Opening totals');
  XLSX.utils.book_append_sheet(book, textSheet(about), 'How to');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}
