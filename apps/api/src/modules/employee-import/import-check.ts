import { createHash } from 'node:crypto';
import type { Employee, EmploymentType, HrFatherOrHusband, HrLegalGroup } from '@prisma/client';
import { indianMobile } from '../../common/auth/staff-login';
import type { SheetCell } from '../../common/spreadsheets/first-sheet';
import type { SecretField } from '../employees/employee-secrets';
import { isUnder14 } from '../hr-job/under-14';
import { inWords } from '../hr-setup/refusals';
import { workingPeriod, type Employment } from '../hr-setup/roster-day';
import { CellProblem, codeUpTo, dayOf, digits, emailOf, inYears, linesUpTo, mobileOf, oneOf, panOf, textUpTo, type CellReader } from './import-cells';
import {
  APPRENTICE, COLUMNS, EMPLOYMENT_TYPES, GENDER_WORDS, LEGAL_GROUPS, MOST_PEOPLE, PRIVATE_COLUMNS, RELATIVES, same, type ColumnName, type PrivateColumn,
} from './import-columns';
import { nobodyInFile, tooManyPeople } from './import-refusals';

/**
 * Checks a file with new employees against the company. No database here: the cells and what the company has go in, every
 * problem of every row comes out, and beside it the people as they would be saved.
 */
export type Sheet = readonly (readonly (SheetCell | undefined)[])[];

export type Problem = { column: string | null; code: string; text: string; kind: 'ERROR' | 'WARNING' };
/** `row` as Excel counts it. */
export type CheckedRow = { row: number; name: string | null; employeeCode: string | null; problems: Problem[] };
export type CheckedFile = { checked: string; people: number; errors: number; warnings: number; newDepartments: string[]; rows: CheckedRow[] };

type KnownPerson = Employment & Pick<Employee, 'id' | 'employeeCode' | 'name' | 'phone'>;
export type Company = {
  today: Date;
  /** Whether the person who imports may see PAN, PF, ESI and Aadhaar. */
  mayPrivate: boolean;
  /** Whether a person without an employee number gets one. The numbers belong to a shop. */
  canNumber: boolean;
  people: KnownPerson[];
  /** The active ones. `isOpen`: this person may put somebody there. */
  shops: { id: string; name: string; isOpen: boolean }[];
  departments: { id: string; name: string; isActive: boolean }[];
  /** The same file was saved here before. */
  wasSaved: boolean;
};

/** Somebody who is here, or somebody else in the file, by their place in it. */
type Manager = { id: string } | { place: number };
export type NewPerson = {
  employeeCode: string | null;
  name: string;
  fatherOrHusbandName: string | null;
  fatherOrHusband: HrFatherOrHusband | null;
  gender: string | null;
  dateOfBirth: Date | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  emergencyContact: string | null;
  numbers: Partial<Record<SecretField, string>>;
  joiningDate: Date | null;
  shopId: string | null;
  /** A new one has no id yet. */
  department: { id: string | null; name: string } | null;
  designation: string | null;
  manager: Manager | null;
  employmentType: EmploymentType;
  legalGroup: HrLegalGroup | null;
  apprentice: boolean;
};

const REQUIRED: readonly ColumnName[] = ['Full name', 'Joining day'];
const PRIVATE_READERS: Record<PrivateColumn, CellReader<string>> = {
  PAN: panOf,
  'PF number': digits(12, 'Type the 12 digits of the UAN.'),
  'ESI number': digits(10, 'Type 10 digits.'),
  'Aadhaar last four digits': digits(4, 'Type only the last four digits.'),
};
const MOST = { code: 30, name: 150, address: 500, emergencyContact: 200, department: 100, designation: 100 } as const;

/** One row of the file, with what is wrong in it. */
class Row {
  readonly problems: Problem[] = [];
  person!: NewPerson;
  managerText: string | null = null;

  constructor(readonly number: number, private readonly cells: readonly (SheetCell | undefined)[], private readonly columnOf: ReadonlyMap<ColumnName, number>) {}

  private cell(column: ColumnName): SheetCell | undefined {
    const at = this.columnOf.get(column);
    return at === undefined ? undefined : this.cells[at];
  }
  /** The text as it stands, for the answer. */
  shown = (column: ColumnName, most: number): string | null => this.cell(column)?.text.slice(0, most) || null;
  isEmpty = (column: ColumnName): boolean => !this.cell(column);
  error = (column: ColumnName, code: string, text: string) => void this.problems.push({ column, code, text, kind: 'ERROR' });
  warn = (column: ColumnName, code: string, text: string) => void this.problems.push({ column, code, text, kind: 'WARNING' });

  /** Null for an empty cell, and for a wrong one after its problem is noted. */
  read<T>(column: ColumnName, reader: CellReader<T>): T | null {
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

/** Throws only what concerns the file as a whole. `checksum`: of the file. */
export function checkFile(sheet: Sheet, checksum: string, company: Company): { result: CheckedFile; people: NewPerson[] } {
  const { columnOf, problems: headProblems } = readHeader(sheet);
  const columns = [...columnOf.values()];
  const filled = sheet.flatMap((cells, index) => (index > 0 && columns.some((column) => hasValue(cells[column])) ? [new Row(index + 1, cells, columnOf)] : []));
  if (filled.length > MOST_PEOPLE) throw tooManyPeople(filled.length);
  if (!filled.length && !headProblems.length) throw nobodyInFile();

  const known = new Known(company);
  for (const row of filled) checkRow(row, columnOf, known);
  findTwins(filled, known);
  findManagers(filled, known);
  if (company.wasSaved) headProblems.push({ column: null, code: 'SAME_FILE', text: 'This file was saved before.', kind: 'WARNING' });

  const rows: CheckedRow[] = [
    ...(headProblems.length ? [{ row: 1, name: null, employeeCode: null, problems: headProblems }] : []),
    ...filled.map((row) => ({ row: row.number, name: row.shown('Full name', MOST.name), employeeCode: row.shown('Employee number', MOST.code), problems: row.problems })),
  ];
  const count = (kind: Problem['kind']) => rows.reduce((sum, { problems }) => sum + problems.filter((problem) => problem.kind === kind).length, 0);
  const people = filled.map(({ person }) => person);
  const newDepartments = [...new Map(people.flatMap(({ department }) => (department && !department.id ? [[same(department.name), department.name] as const] : [])).reverse()).values()].reverse();
  const result = { people: filled.length, errors: count('ERROR'), warnings: count('WARNING'), newDepartments, rows };
  // Also names what the words of the file stand for here: "Ravi" can be somebody else tomorrow.
  const checked = createHash('sha256').update(JSON.stringify([checksum, people, result])).digest('hex');
  return { result: { checked, ...result }, people };
}

/** A row or a column with nothing but the rest of merged cells has nothing of its own. */
const hasValue = (cell: SheetCell | undefined) => !!cell && cell.kind !== 'merged';

function readHeader(sheet: Sheet): { columnOf: Map<ColumnName, number>; problems: Problem[] } {
  const columnOf = new Map<ColumnName, number>();
  const problems: Problem[] = [];
  const error = (column: string, code: string, text: string) => void problems.push({ column, code, text, kind: 'ERROR' });
  const used = new Set<number>();
  for (const cells of sheet) cells.forEach((cell, at) => { if (hasValue(cell)) used.add(at); });
  for (const at of [...used].sort((a, b) => a - b)) {
    const header = sheet[0][at]?.text.slice(0, 100) ?? '';
    const found = COLUMNS.find(({ name }) => same(name) === same(header).replace(/'/g, '’'));
    if (found && columnOf.has(found.name)) error(header, 'COLUMN_TWICE', 'This column is there twice. Delete one.');
    else if (found) columnOf.set(found.name, at);
    else if (header) error(header, 'UNKNOWN_COLUMN', 'This column is not in the template. Delete it, or use the name of the template.');
    // Nothing is left out without a word.
    else error(`Column ${letterOf(at)}`, 'NO_HEADER', 'The first row has no name for this column. Type the name from the template, or delete the column.');
  }
  for (const name of REQUIRED) if (!columnOf.has(name)) error(name, 'COLUMN_MISSING', 'This column is needed. Take it from the template.');
  return { columnOf, problems };
}

/** A, B … Z, AA */
const letterOf = (at: number): string => (at < 26 ? '' : letterOf(Math.floor(at / 26) - 1)) + String.fromCharCode(65 + (at % 26));

/** What the company has, by what the file can say. */
class Known {
  readonly today: Date;
  readonly mayPrivate: boolean;
  readonly canNumber: boolean;
  readonly working: KnownPerson[];
  private readonly codes: ReadonlySet<string>;
  private readonly names: ReadonlySet<string>;
  private readonly mobiles: ReadonlyMap<string, KnownPerson>;
  private readonly leavers: ReadonlyMap<string, KnownPerson>;
  private readonly shopsByName: ReadonlyMap<string, Company['shops']>;
  private readonly departmentsByName: ReadonlyMap<string, Company['departments']>;

  constructor({ people, today, mayPrivate, canNumber, shops, departments }: Company) {
    this.today = today;
    this.mayPrivate = mayPrivate;
    this.canNumber = canNumber;
    this.working = people.filter((person) => workingPeriod(person, today, null));
    this.codes = new Set(people.map(({ employeeCode }) => same(employeeCode)));
    this.names = new Set(people.map(({ name }) => same(name)));
    this.mobiles = new Map(people.flatMap((person) => { const mobile = indianMobile(person.phone); return mobile ? [[mobile.slice(-10), person] as const] : []; }));
    this.leavers = new Map(people.flatMap((person) => [person.name, person.employeeCode].map((value) => [same(value), person] as const)));
    this.shopsByName = byKey(shops, ({ name }) => name);
    this.departmentsByName = byKey(departments, ({ name }) => name);
  }

  hasCode = (code: string) => this.codes.has(same(code));
  hasName = (name: string) => this.names.has(same(name));
  withMobile = (mobile: string) => this.mobiles.get(mobile);
  shops = (name: string) => this.shopsByName.get(same(name)) ?? [];
  /** Two that look the same can be here already. Then an active one counts, and among these the one that is typed exactly. */
  department = (name: string) => {
    const [alike, typed] = [this.departmentsByName.get(same(name)) ?? [], name.toLowerCase()];
    const active = alike.filter(({ isActive }) => isActive);
    const from = active.length ? active : alike;
    return from.find((department) => department.name.toLowerCase() === typed) ?? from.at(0);
  };
  /** Somebody who was here and is asked for after everybody who works here, by number or name. */
  leaver = (text: string) => this.leavers.get(same(text));
}

/** What looks the same together. Nothing without a value. */
function byKey<T>(all: readonly T[], valueOf: (one: T) => string | null): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const one of all) {
    const key = same(valueOf(one) ?? '');
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(one);
    else groups.set(key, [one]);
  }
  return groups;
}

const NOBODY: NewPerson = {
  employeeCode: null, name: '', fatherOrHusbandName: null, fatherOrHusband: null, gender: null, dateOfBirth: null, phone: null, email: null, address: null, emergencyContact: null,
  numbers: {}, joiningDate: null, shopId: null, department: null, designation: null, manager: null, employmentType: 'FULL_TIME', legalGroup: null, apprentice: false,
};

function checkRow(row: Row, columnOf: ReadonlyMap<ColumnName, number>, known: Known): void {
  const { error, warn } = row;
  const { today } = known;
  row.person = NOBODY;
  const employeeCode = row.read('Employee number', codeUpTo(MOST.code));
  if (/^example/i.test(employeeCode ?? '')) return error('Employee number', 'EXAMPLE_ROW', 'This is the example of the template. Delete the row.');
  if (employeeCode && known.hasCode(employeeCode)) error('Employee number', 'NUMBER_TAKEN', 'Somebody has this number already. The file adds only new people.');
  if (row.isEmpty('Employee number') && !known.canNumber) error('Employee number', 'NUMBER_NEEDED', 'Type an employee number. People are numbered automatically once the company has a shop.');

  const isMissing = (column: ColumnName) => columnOf.has(column) && row.isEmpty(column);
  const name = row.read('Full name', textUpTo(MOST.name)) ?? '';
  if (isMissing('Full name')) error('Full name', 'NEEDED', 'Type the full name.');
  if (name && known.hasName(name)) warn('Full name', 'SAME_NAME', 'Somebody with this name is here already. Check that it is another person.');

  const [relative, relation] = ['Father’s or husband’s name', 'Father or husband'] as const;
  const fatherOrHusbandName = row.read(relative, textUpTo(MOST.name));
  const fatherOrHusband = row.read(relation, oneOf(RELATIVES));
  if (row.isEmpty(relative) !== row.isEmpty(relation)) error(row.isEmpty(relative) ? relative : relation, 'BOTH_NEEDED', 'Fill in both columns, or neither.');
  const gender = row.read('Gender', oneOf(GENDER_WORDS));

  const joiningDate = row.read('Joining day', dayOf);
  const dateOfBirth = row.read('Date of birth', dayOf);
  const lastJoiningDay = inYears(today, 1);
  if (isMissing('Joining day')) error('Joining day', 'NEEDED', 'Type the joining day.');
  if (joiningDate && joiningDate > lastJoiningDay) error('Joining day', 'TOO_LATE', `Type a day up to ${inWords(lastJoiningDay)}.`);
  if (row.isEmpty('Date of birth')) warn('Date of birth', 'NO_BIRTH_DATE', 'No date of birth. You can add it later.');
  if (isUnder14(dateOfBirth, joiningDate ?? today)) error('Date of birth', 'UNDER_14', 'This person is under 14 on the joining day.');
  else if (dateOfBirth && inYears(dateOfBirth, 18) > today) warn('Date of birth', 'UNDER_18', 'This person is under 18. Other rules hold for them.');

  const phone = row.read('Mobile number', mobileOf);
  if (row.isEmpty('Mobile number')) warn('Mobile number', 'NO_MOBILE', 'No mobile number. This person cannot use the phone app.');

  const numbers: NewPerson['numbers'] = {};
  for (const [column, field] of Object.entries(PRIVATE_COLUMNS) as [PrivateColumn, SecretField][]) {
    if (row.isEmpty(column)) continue;
    const number = known.mayPrivate ? row.read(column, PRIVATE_READERS[column]) : null;
    if (number) numbers[field] = number;
    if (!known.mayPrivate) error(column, 'NOT_ALLOWED', 'You may not save this number. Delete the column.');
  }

  row.managerText = row.read('Manager', codeUpTo(MOST.name));
  if (row.isEmpty('Manager')) warn('Manager', 'NO_MANAGER', 'No manager. HR decides about this person’s requests.');
  row.person = {
    employeeCode, name, fatherOrHusbandName, fatherOrHusband, gender, dateOfBirth, phone, numbers, joiningDate,
    email: row.read('Email', emailOf),
    address: row.read('Address', linesUpTo(MOST.address)),
    emergencyContact: row.read('Emergency contact', linesUpTo(MOST.emergencyContact)),
    shopId: shopOf(row, known),
    department: departmentOf(row, known),
    designation: row.read('Designation', textUpTo(MOST.designation)),
    manager: null,
    employmentType: row.read('Employment type', oneOf(EMPLOYMENT_TYPES)) ?? 'FULL_TIME',
    legalGroup: row.read('Legal group', oneOf(LEGAL_GROUPS)),
    apprentice: row.read('Apprentice', oneOf(APPRENTICE)) ?? false,
  };
}

function shopOf(row: Row, known: Known): string | null {
  const name = row.read('Shop', textUpTo(MOST.name));
  if (row.isEmpty('Shop')) row.warn('Shop', 'NO_SHOP', 'No shop. You can choose it later.');
  if (!name) return null;
  const [shop, other] = known.shops(name);
  if (!shop) row.error('Shop', 'SHOP_UNKNOWN', 'No shop has this name. Type it as on the website.');
  else if (other) row.error('Shop', 'SHOP_UNCLEAR', 'Two shops have this name. Leave it empty here, and choose the shop on the page of the person.');
  else if (!shop.isOpen) row.error('Shop', 'SHOP_NOT_YOURS', 'You may not add anybody to this shop.');
  return shop?.id ?? null;
}

function departmentOf(row: Row, known: Known): NewPerson['department'] {
  const name = row.read('Department', textUpTo(MOST.department));
  if (!name) return null;
  const department = known.department(name);
  if (department && !department.isActive) row.error('Department', 'DEPARTMENT_ARCHIVED', 'This department is in the archive. Take it out first, or type another one.');
  return department ? { id: department.id, name: department.name } : { id: null, name };
}

function findTwins(rows: Row[], known: Known): void {
  for (const twins of byKey(rows, ({ person }) => person.employeeCode).values()) {
    if (twins.length > 1) for (const row of twins) row.error('Employee number', 'NUMBER_TWICE', 'This number is in the file twice.');
  }
  for (const twins of byKey(rows, ({ person }) => person.phone).values()) {
    const owner = known.withMobile(twins[0].person.phone!);
    for (const row of twins) {
      const other = twins.find((twin) => twin !== row);
      if (other) row.warn('Mobile number', 'MOBILE_TWICE', `Row ${other.number} has the same number.`);
      if (owner) row.warn('Mobile number', 'MOBILE_TAKEN', `${owner.name} has this number.`);
    }
  }
}

/** A manager can also stand further down in the file. */
function findManagers(rows: Row[], known: Known): void {
  const all = [
    ...known.working.map(({ id, employeeCode, name }) => ({ code: employeeCode, name, who: { id } as Manager })),
    ...rows.map(({ person }, place) => ({ code: person.employeeCode, name: person.name, who: { place } as Manager })),
  ];
  const [codes, names] = [byKey(all, ({ code }) => code), byKey(all, ({ name }) => name)];
  for (const row of rows) {
    const text = row.managerText;
    if (!text) continue;
    const numbered = codes.get(same(text)) ?? [];
    const exact = numbered.filter(({ code }) => code === text);
    const found = exact.length ? exact.slice(0, 1) : numbered.length ? numbered : names.get(same(text)) ?? [];
    if (found.length === 1) row.person = { ...row.person, manager: found[0].who };
    else if (numbered.length > 1) row.error('Manager', 'MANAGER_UNCLEAR', 'Two people have this number, one of them with other capital letters. Type it exactly.');
    else if (found.length > 1) row.error('Manager', 'MANAGER_UNCLEAR', `${found.length} people are called ${text}. Type the employee number.`);
    else if (known.leaver(text)) row.error('Manager', 'MANAGER_LEFT', `${known.leaver(text)!.name} does not work here any more. Type another manager.`);
    else row.error('Manager', 'MANAGER_UNKNOWN', 'Nobody has this number or name. Check it, or add the person to the file.');
  }
  // Nobody who is here reports to somebody new, so a circle has only people of the file.
  const above = (place: number) => { const { manager } = rows[place].person; return manager && 'place' in manager ? manager.place : null; };
  for (const [start, row] of rows.entries()) {
    let place = above(start);
    for (let steps = 0; place !== null && steps < rows.length; steps += 1) {
      if (place === start) {
        const [name, manager] = [row.person.name, rows[above(start)!].person.name];
        const text = above(start) === start
          ? 'Nobody can report to themselves. Type another manager.'
          : `${name && manager ? `${name} reports to ${manager}, and that leads back to ${name}. ` : ''}People cannot report to each other in a circle. Change one of them.`;
        row.error('Manager', 'MANAGER_LOOP', text);
        break;
      }
      place = above(place);
    }
  }
}
