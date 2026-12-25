import * as XLSX from 'xlsx';
import { textSheet } from '../../common/spreadsheets/list-file';
import { inWords } from '../hr-setup/refusals';
import { openingOf } from './balance';
import type { LeaveStart, TypeFacts } from './leave-rules';
import { leaveYearOf, type LeaveYear } from './leave-year';
import { FIXED_COLUMNS, type OpeningPerson } from './opening-check';

const monthOf = (day: Date) => day.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** "2027", and "April 2027 to March 2028" when the leave year starts in April. */
const nameOf = ({ year, from, to }: LeaveYear) => (from.getUTCMonth() ? `${monthOf(from)} to ${monthOf(to)}` : String(year));

/** The file to fill in: a row for each person and a column for each type, with the numbers that are here already. */
export function openingTemplate({ start, types, people }: { start: LeaveStart; types: readonly TypeFacts[]; people: readonly OpeningPerson[] }): Buffer {
  const [number, name] = FIXED_COLUMNS;
  const columns = [
    [number, ...people.map(({ employeeCode }) => employeeCode)],
    [name, ...people.map((person) => person.name)],
    ...types.map((type) => [type.name, ...people.map(({ lines }) => String(openingOf(lines, type.id) ?? ''))]),
  ];
  const year = leaveYearOf(start.from, start.yearStart);
  const isFirstDay = year.from.getTime() === start.from.getTime();
  const days = `What the person has left at the start of ${inWords(start.from)}, before the days given on that day.${isFirstDay ? ` Without the days of ${nameOf(year)}.` : ''} An empty cell is 0.`;
  const about = [['Column', number, name, ...types.map((type) => type.name)], ['What to type', 'Decides whose row it is. Do not change it.', 'Only for you to read.', ...types.map(() => days)]];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, textSheet(columns), 'Opening balances');
  XLSX.utils.book_append_sheet(book, textSheet(about), 'How to');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}
