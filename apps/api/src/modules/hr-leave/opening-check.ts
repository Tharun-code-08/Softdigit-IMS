import { createHash } from 'node:crypto';
import type { Employee } from '@prisma/client';
import { CellProblem, checkedRows, codeUpTo, filledRows, readHeader, Row, same, type CellReader, type CheckedRow, type Sheet } from '../../common/spreadsheets/list-file';
import type { LawRow } from '../hr-settings/law-values';
import { inWords } from '../hr-setup/refusals';
import { workingPeriod } from '../hr-setup/roster-day';
import { versionOn } from '../hr-setup/shift-times';
import { formatDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { isInHundredths, openingFits, openingOf, smallestOpening } from './balance';
import { isFor, type LeavePerson } from './credits';
import { hasBalance, inDays, leastOf, type LeaveStart, type TypeFacts } from './leave-rules';

/**
 * Checks a file with what each person has left when leave starts here. No database here: the cells and what the company has
 * go in, every problem of every row comes out, and beside it the numbers as they would be saved.
 */
export type CheckedOpening = { checked: string; people: number; errors: number; warnings: number; rows: CheckedRow[] };

export type OpeningPerson = LeavePerson & Pick<Employee, 'id' | 'employeeCode' | 'name'>;
export type OpeningCompany = {
  start: LeaveStart;
  law: readonly LawRow[];
  types: readonly TypeFacts[];
  people: OpeningPerson[];
  /** The records of the person who sends the file. None for the Owner, who may enter their own. */
  own: readonly string[];
};

const [NUMBER, NAME] = ['Employee number', 'Name'];
/** The columns beside those of the leave types, so no type can be called like one of them. */
export const FIXED_COLUMNS: readonly string[] = [NUMBER, NAME];
const LONGEST = { number: 30, name: 150 };

/** The types with a column: their days are counted, they are in use, and they are there on the first day of leave. */
export const openingTypes = (types: readonly TypeFacts[], { from }: LeaveStart): TypeFacts[] =>
  types.filter(({ kind, archived, restoredOn, versions }) => hasBalance(kind) && !archived && !(restoredOn && restoredOn > from) && !!versionOn(versions, from));

/** Whether somebody works here on the first day of leave. */
export const isHereAtStart = (person: LeavePerson, { from }: LeaveStart): boolean => workingPeriod(person, from, from) !== null;

/** What was saved can stay or go, also when the type is no longer for the person, or they turn out to have joined later. */
export const hasOpening = (person: LeavePerson, type: TypeFacts, start: LeaveStart): boolean =>
  (isHereAtStart(person, start) && isFor(person, type, start.from)) || openingOf(person.lines, type.id) !== null;

/** Whether there is an opening balance to enter or to take back. */
export const hasAnyOpening = (person: LeavePerson, types: readonly TypeFacts[], start: LeaveStart): boolean =>
  isHereAtStart(person, start) || types.some((type) => hasOpening(person, type, start));

/** Why somebody cannot have this number as their opening balance; null: they can. */
export function wrongOpening(person: LeavePerson, type: TypeFacts, start: LeaveStart, days: number): { code: 'NOT_FOR_THEM' } | { code: 'TOO_LOW'; least: number } | null {
  const saved = openingOf(person.lines, type.id) ?? 0;
  if (days > saved && !(isHereAtStart(person, start) && isFor(person, type, start.from))) return { code: 'NOT_FOR_THEM' };
  // Only a lower number can bring a balance below zero.
  return days >= saved || openingFits(person, type, start)(days) ? null : { code: 'TOO_LOW', least: smallestOpening(person, type, start) };
}

export const WRONG_DAYS = 'Type a number from 0 to 365 with at most two decimals.';
export const isDaysOfOpening = (days: unknown): days is number => typeof days === 'number' && days >= 0 && days <= 365 && isInHundredths(days);

/** Typed as a number or as text. What a formula leaves behind is rounded: 4.199999999999999 is 4.2. */
const numberOfDays: CellReader<number> = ({ kind, text }) => {
  const typed = kind === 'number' || (kind === 'text' && /^\d*\.?\d+$/.test(text)) ? Number(text) : NaN;
  const days = Math.round(typed * 100) / 100;
  if (!(isDaysOfOpening(days) && Math.abs(days - typed) < 0.000_001)) throw new CellProblem('BAD_DAYS', WRONG_DAYS);
  return days;
};

/** Throws only what concerns the file as a whole. `checksum`: of the file. */
export function checkOpening(sheet: Sheet, checksum: string, company: OpeningCompany): { result: CheckedOpening; people: { employeeId: string; days: Map<string, number> }[] } {
  const types = openingTypes(company.types, company.start);
  const names = types.map(({ name }) => name);
  const header = readHeader(sheet, [...FIXED_COLUMNS, ...names], [NUMBER, ...names]);
  const rows = filledRows(sheet, header).map(({ number, cells }) => new Row(number, cells, header.columnOf));

  const byNumber = groupBy(company.people, ({ employeeCode }) => same(employeeCode));
  // Without the column of the numbers nobody can be found, and the header says so.
  const found = (header.columnOf.has(NUMBER) ? rows : []).flatMap((row) => {
    const person = personOf(row, byNumber, company, types);
    return person ? [{ row, person }] : [];
  });
  for (const twins of groupBy(found, ({ person }) => person.id).values()) {
    if (twins.length > 1) for (const { row } of twins) row.error(NUMBER, 'NUMBER_TWICE', 'This number is in the file twice.');
  }
  const columns = types.filter(({ name }) => header.columnOf.has(name));
  const people = found.map(({ row, person }) => ({ person, days: daysOf(row, person, columns, company) }));

  const result = {
    people: rows.length,
    ...checkedRows(header.problems, rows.map((row) => ({ row: row.number, name: row.shown(NAME, LONGEST.name), employeeCode: row.shown(NUMBER, LONGEST.number), problems: row.problems }))),
  };
  // Also names what the numbers of the file stand for here, and what is here now: both can be something else at the save.
  const meant = people.map(({ person, days }) => [person.id, [...days].map(([typeId, number]) => [typeId, number, openingOf(person.lines, typeId)])]);
  const checked = createHash('sha256').update(JSON.stringify([checksum, formatDay(company.start.from), result, meant])).digest('hex');
  return { result: { checked, ...result }, people: people.map(({ person, days }) => ({ employeeId: person.id, days })) };
}

/** Whose numbers a row has. Null when nobody's can be taken from it: then the row says why. */
function personOf(row: Row<string>, byNumber: ReadonlyMap<string, OpeningPerson[]>, { start, own }: OpeningCompany, types: readonly TypeFacts[]): OpeningPerson | null {
  const refuse = (code: string, text: string) => { row.error(NUMBER, code, text); return null; };
  if (row.isEmpty(NUMBER)) return refuse('NEEDED', 'Type the employee number.');
  const code = row.read(NUMBER, codeUpTo(LONGEST.number));
  if (code === null) return null;
  const alike = byNumber.get(same(code)) ?? [];
  // Two numbers can differ in their capital letters only: then it must be typed exactly.
  const person = alike.find(({ employeeCode }) => employeeCode === code) ?? (alike.length === 1 ? alike[0] : null);
  if (!person) return refuse('NUMBER_UNKNOWN', 'Nobody here has this number.');
  if (!hasAnyOpening(person, types, start)) return refuse('NOT_HERE_THEN', `${person.name} does not work here on ${inWords(start.from)}. Delete the row.`);
  if (own.includes(person.id)) return refuse('OWN_RECORD', 'This is your own record. The Owner enters it. Delete the row.');
  const name = row.shown(NAME, LONGEST.name);
  if (name && same(name) !== same(person.name)) row.warn(NAME, 'OTHER_NAME', `${person.employeeCode} is ${person.name} here.`);
  return person;
}

/** The number of each type that is for the person. An empty cell is 0. */
function daysOf(row: Row<string>, person: OpeningPerson, types: readonly TypeFacts[], { law, start }: OpeningCompany): Map<string, number> {
  const limit = leastOf(law, 'EARNED', start.from)?.carryOver;
  const days = new Map<string, number>();
  for (const type of types) {
    const typed = row.isEmpty(type.name) ? 0 : row.read(type.name, numberOfDays);
    if (typed === null) continue;
    const wrong = wrongOpening(person, type, start, typed);
    if (wrong?.code === 'NOT_FOR_THEM') row.error(type.name, wrong.code, 'This type is not for this person. Leave it empty.');
    if (!hasOpening(person, type, start)) continue;
    if (wrong?.code === 'TOO_LOW') row.error(type.name, wrong.code, `At least ${inDays(wrong.least)}. Otherwise a balance falls below zero.`);
    if (type.kind === 'EARNED' && limit && typed > limit) row.warn(type.name, 'OVER_LIMIT', `More than the ${limit} days the law lets people save up. They are taken as they are.`);
    days.set(type.id, typed);
  }
  return days;
}
