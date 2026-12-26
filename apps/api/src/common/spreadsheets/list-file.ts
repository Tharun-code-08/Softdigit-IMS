import { BadRequestException, ConflictException } from '@nestjs/common';
import * as XLSX from 'xlsx';
import { assertSafeXlsx, detectKind, extensionOf, FileRejectedError, sha256 } from './file-inspection';
import { readFirstSheet, shownNumber, tidy, type SheetCell } from './first-sheet';

/**
 * A list of people in an Excel file: one row for each, and the columns found by their header, in any order. What a column
 * holds is known only where the list is used. The website names the same limits.
 */
export const MOST_PEOPLE = 500;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
/** What the file may take unpacked. 500 people need less than one of these. */
const MOST_UNPACKED_BYTES = 20 * 1024 * 1024;
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** The reason in the history of what a file has changed. */
export const FROM_A_FILE = 'From an Excel file';

/** What is refused as a whole, each with its code. What is wrong in a row stands in the result of the check. */
const wrongFile = (code: string, message: string) => new BadRequestException({ code, message, details: { field: 'file' } });

export const noFile = () => wrongFile('BAD_FILE', 'Choose an Excel file that ends in .xlsx.');
const badFile = (message: string) => wrongFile('BAD_FILE', message);
export const fileTooLarge = () => wrongFile('BAD_FILE', 'This file is larger than 2 MB. Split it into two.');
const nobodyInFile = () => wrongFile('NO_PEOPLE', 'There is nobody in this file. Fill in one row for each person.');
const tooManyPeople = (people: number) => wrongFile('TOO_MANY_PEOPLE', `This file has ${people} people. Use at most ${MOST_PEOPLE} in one file.`);

export const checkAgain = (checked: object) => new ConflictException({ code: 'CHECK_AGAIN', message: 'Something changed here since the check. Look at the new result.', details: { checked } });
export const hasErrors = () => new ConflictException({ code: 'HAS_ERRORS', message: 'Correct the errors in the file first.' });
export const keyUsed = () => new ConflictException({ code: 'KEY_USED', message: 'Something went wrong. Check the file again.' });

export type Upload = Pick<Express.Multer.File, 'buffer' | 'originalname'>;
type Cells = readonly (SheetCell | undefined)[];
export type Sheet = readonly Cells[];

/** The first sheet. Every cell counts, or the file is refused. */
export function sheetOf(file: Upload | undefined): { sheet: Sheet; checksum: string } {
  if (!file || extensionOf(file.originalname) !== 'xlsx') throw noFile();
  const { buffer, originalname } = file;
  try {
    // What a browser calls the file depends on the programs of the computer: its name and its content are enough.
    detectKind(originalname, '', buffer);
    assertSafeXlsx(buffer, MOST_UNPACKED_BYTES);
    return { sheet: readFirstSheet(buffer), checksum: sha256(buffer) };
  } catch (error) {
    if (error instanceof FileRejectedError) throw badFile(error.message);
    throw error;
  }
}

/** What looks the same is the same: capital letters, the number of spaces and signs that nobody sees make no difference. */
export const same = (text: string) => tidy(text).replace(/\s+/g, ' ').toLowerCase();

/** What a cell means. One that cannot be used as it stands says why, and what to do. */
export class CellProblem extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export type CellReader<T> = (cell: SheetCell) => T;

/** Text of one line. A date here is a number that Excel took for one, such as 12-24. */
export const textUpTo = (most: number): CellReader<string> => (cell) => linesUpTo(most)({ ...cell, text: cell.text.replace(/\s+/g, ' ') });
/** The same with line breaks, for an address. */
export const linesUpTo = (most: number): CellReader<string> => ({ kind, text }) => {
  if (kind === 'day') throw new CellProblem('NOT_TEXT', 'Excel made a date of this. Type it as text.');
  if (text.length > most) throw new CellProblem('TOO_LONG', `Use at most ${most} characters.`);
  return text;
};

/** An employee number. A number in Excel can look like more than it holds, and people type what they see. */
export const codeUpTo = (most: number): CellReader<string> => (cell) => {
  const shown = shownNumber(cell);
  if (shown !== cell.text) throw new CellProblem('NOT_TEXT', `Excel shows ${shown.slice(0, most)} here, but the cell holds ${cell.text}. Type it as text.`);
  return textUpTo(most)(cell);
};

export type Problem = { column: string | null; code: string; text: string; kind: 'ERROR' | 'WARNING' };
/** `row` as Excel counts it. */
export type CheckedRow = { row: number; name: string | null; employeeCode: string | null; problems: Problem[] };

/** One row of the file, with what is wrong in it. */
export class Row<Column extends string> {
  readonly problems: Problem[] = [];

  constructor(readonly number: number, private readonly cells: Cells, private readonly columnOf: ReadonlyMap<Column, number>) {}

  private cell(column: Column): SheetCell | undefined {
    const at = this.columnOf.get(column);
    return at === undefined ? undefined : this.cells[at];
  }
  /** The text as it stands, for the answer. */
  shown = (column: Column, most: number): string | null => this.cell(column)?.text.slice(0, most) || null;
  isEmpty = (column: Column): boolean => !this.cell(column);
  error = (column: Column, code: string, text: string) => void this.problems.push({ column, code, text, kind: 'ERROR' });
  warn = (column: Column, code: string, text: string) => void this.problems.push({ column, code, text, kind: 'WARNING' });

  /** Null for an empty cell, and for a wrong one after its problem is noted. */
  read<T>(column: Column, reader: CellReader<T>): T | null {
    const cell = this.cell(column);
    if (!cell) return null;
    try {
      if (cell.kind === 'broken') throw new CellProblem('BAD_CELL', 'This cell has an error in it. Type the value itself.');
      if (cell.kind === 'merged') throw new CellProblem('MERGED', 'This cell is merged with others. Unmerge it, and fill in every row.');
      return reader(cell);
    } catch (error) {
      if (!(error instanceof CellProblem)) throw error;
      this.error(column, error.code, error.message);
      return null;
    }
  }
}

/** A row or a column with nothing but the rest of merged cells has nothing of its own. */
const hasValue = (cell: SheetCell | undefined) => !!cell && cell.kind !== 'merged';

/** Names of columns are typed with either apostrophe. */
export const asHeader = (name: string) => same(name).replace(/'/g, '’');

export type Header<Column extends string> = { columnOf: Map<Column, number>; problems: Problem[] };

/** Where each column stands. */
export function readHeader<Column extends string>(sheet: Sheet, columns: readonly Column[], needed: readonly Column[]): Header<Column> {
  const columnOf = new Map<Column, number>();
  const problems: Problem[] = [];
  const error = (column: string, code: string, text: string) => void problems.push({ column, code, text, kind: 'ERROR' });
  const used = new Set<number>();
  for (const cells of sheet) cells.forEach((cell, at) => { if (hasValue(cell)) used.add(at); });
  for (const at of [...used].sort((a, b) => a - b)) {
    const header = sheet[0][at]?.text.slice(0, 100) ?? '';
    const found = columns.find((name) => asHeader(name) === asHeader(header));
    if (found && columnOf.has(found)) error(header, 'COLUMN_TWICE', 'This column is there twice. Delete one.');
    else if (found) columnOf.set(found, at);
    else if (header) error(header, 'UNKNOWN_COLUMN', 'This column is not in the template. Delete it, or use the name of the template.');
    // Nothing is left out without a word.
    else error(`Column ${letterOf(at)}`, 'NO_HEADER', 'The first row has no name for this column. Type the name from the template, or delete the column.');
  }
  for (const name of needed) if (!columnOf.has(name)) error(name, 'COLUMN_MISSING', 'This column is needed. Take it from the template.');
  return { columnOf, problems };
}

/** A, B … Z, AA */
const letterOf = (at: number): string => (at < 26 ? '' : letterOf(Math.floor(at / 26) - 1)) + String.fromCharCode(65 + (at % 26));

/** The rows with something in a column that was found. Throws only what concerns the file as a whole. */
export function filledRows(sheet: Sheet, { columnOf, problems }: Header<string>): { number: number; cells: Cells }[] {
  const columns = [...columnOf.values()];
  const filled = sheet.flatMap((cells, index) => (index > 0 && columns.some((column) => hasValue(cells[column])) ? [{ number: index + 1, cells }] : []));
  if (filled.length > MOST_PEOPLE) throw tooManyPeople(filled.length);
  if (!filled.length && !problems.length) throw nobodyInFile();
  return filled;
}

/** The two columns that every list has: the first decides whose row it is, the second is only for people to read. */
export const NUMBER_COLUMN = 'Employee number';
export const NAME_COLUMN = 'Name';
const LONGEST = { number: 30, name: 150 };

/**
 * Whose numbers each row has. A row from which nobody's can be taken says why and is left out. `refusal`: why this list does not
 * take somebody who was found; null: it does.
 */
export function peopleIn<P extends { id: string; employeeCode: string; name: string }>(
  rows: readonly Row<string>[], { columnOf }: Header<string>, people: readonly P[], refusal: (person: P) => { code: string; text: string } | null,
): { row: Row<string>; person: P }[] {
  // Without the column of the numbers nobody can be found, and the header says so.
  if (!columnOf.has(NUMBER_COLUMN)) return [];
  const byNumber = new Map<string, P[]>();
  for (const person of people) byNumber.set(same(person.employeeCode), [...(byNumber.get(same(person.employeeCode)) ?? []), person]);
  const personOf = (row: Row<string>): P | null => {
    const refuse = (code: string, text: string) => { row.error(NUMBER_COLUMN, code, text); return null; };
    if (row.isEmpty(NUMBER_COLUMN)) return refuse('NEEDED', 'Type the employee number.');
    const code = row.read(NUMBER_COLUMN, codeUpTo(LONGEST.number));
    if (code === null) return null;
    const alike = byNumber.get(same(code)) ?? [];
    // Two numbers can differ in their capital letters only: then it must be typed exactly.
    const person = alike.find(({ employeeCode }) => employeeCode === code) ?? (alike.length === 1 ? alike[0] : null);
    if (!person) return refuse('NUMBER_UNKNOWN', 'Nobody here has this number.');
    const why = refusal(person);
    if (why) return refuse(why.code, why.text);
    const name = row.shown(NAME_COLUMN, LONGEST.name);
    if (name && same(name) !== same(person.name)) row.warn(NAME_COLUMN, 'OTHER_NAME', `${person.employeeCode} is ${person.name} here.`);
    return person;
  };
  const found = rows.flatMap((row) => { const person = personOf(row); return person ? [{ row, person }] : []; });
  const times = new Map<string, number>();
  for (const { person } of found) times.set(person.id, (times.get(person.id) ?? 0) + 1);
  for (const { row, person } of found) if (times.get(person.id)! > 1) row.error(NUMBER_COLUMN, 'NUMBER_TWICE', 'This number is in the file twice.');
  return found;
}

/** The answer about a list of people whose rows are named by the two columns. */
export const checkedList = (header: Header<string>, rows: readonly Row<string>[]) => ({
  people: rows.length,
  ...checkedRows(header.problems, rows.map((row) => ({ row: row.number, name: row.shown(NAME_COLUMN, LONGEST.name), employeeCode: row.shown(NUMBER_COLUMN, LONGEST.number), problems: row.problems }))),
});

/** The rows as they are answered, and what was found in them. What is wrong with the header stands first, as row 1. */
export function checkedRows(headProblems: Problem[], people: CheckedRow[]): { errors: number; warnings: number; rows: CheckedRow[] } {
  const rows = [...(headProblems.length ? [{ row: 1, name: null, employeeCode: null, problems: headProblems }] : []), ...people];
  const count = (kind: Problem['kind']) => rows.reduce((sum, { problems }) => sum + problems.filter((problem) => problem.kind === kind).length, 0);
  return { errors: count('ERROR'), warnings: count('WARNING'), rows };
}

/** `columns`: the header and the values below it. Every cell is text, so nothing in it can be a formula. */
export function textSheet(columns: string[][], rows = Math.max(...columns.map((column) => column.length))): XLSX.WorkSheet {
  const sheet: XLSX.WorkSheet = { '!ref': XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows - 1, c: columns.length - 1 } }) };
  columns.forEach((column, c) => {
    for (let r = 0; r < rows; r += 1) sheet[XLSX.utils.encode_cell({ r, c })] = column[r] ? { t: 's', v: column[r], z: '@' } : { t: 'z', z: '@' };
  });
  sheet['!cols'] = columns.map((column) => ({ wch: Math.min(60, Math.max(...column.map((text) => text.length)) + 2) }));
  return sheet;
}
