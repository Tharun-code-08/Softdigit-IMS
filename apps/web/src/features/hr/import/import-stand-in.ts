import type { CellObject } from 'xlsx';
import { refusal } from '../api/stand-in';
import { addDays, formatDay } from '../data/dates';
import * as sample from '../data/sample';
import { EMPLOYMENT_TYPES } from '../employees/employee-status';
import { CellProblem, dayOf, digitsOf, mobileOf, textOf } from './import-cells';
import { COLUMNS, importFileProblem, MOST_PEOPLE, type ColumnName } from './import-columns';
import type { Checked, ImportProblem, ImportRow, Saved, SaveImport } from './import-types';

/*
  Reads and checks a real .xlsx in the browser, against made-up people. On the server this is one address for the check
  and one for the save; between the two nothing is stored.
*/
type Known = { code: string; name: string; mobile: string };
type Row = { line: ImportRow; code: string; name: string; mobile: string; department: string; managerText: string; manager: string | null };

const TODAY = sample.TODAY;
const SHOPS = sample.shops().map((shop) => same(shop.name));
const WORDS: Partial<Record<ColumnName, readonly string[]>> = {
  'Father or husband': ['Father', 'Husband'],
  Gender: ['Female', 'Male', 'Other'],
  'Employment type': EMPLOYMENT_TYPES.map((type) => type.label),
  'Legal group': ['Manager', 'Supervisor', 'Worker', 'Mainly travelling'],
  Apprentice: ['Yes', 'No'],
};

let known: Known[];
let departments: string[];
let savedFiles: Set<string>;
let savedKeys: Map<string, { file: string; saved: Saved }>;

export function resetImport() {
  const staff = sample.employees();
  known = staff.map((employee) => ({ code: employee.id, name: employee.name, mobile: employee.phone.replace(/\D/g, '').slice(-10) }));
  departments = [...new Set(staff.map((employee) => employee.department))];
  savedFiles = new Set();
  savedKeys = new Map();
}

/** Capital letters and outer spaces make no difference. */
function same(text: string) { return text.trim().toLowerCase(); }
const yearsBefore = (day: string, years: number) => `${Number(day.slice(0, 4)) - years}${day.slice(4)}`;

function fingerprint(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return `${bytes.length}-${hash.toString(16)}`;
}

async function readFile(file: File) {
  const problem = importFileProblem(file);
  if (problem) throw refusal('BAD_FILE', problem, 'file');
  const excel = await import('xlsx');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const book = excel.read(bytes, { type: 'array', cellNF: true });
    return { excel, id: fingerprint(bytes), sheet: book.Sheets[book.SheetNames[0]] };
  } catch {
    throw refusal('BAD_FILE', 'This file cannot be read. Save it again in Excel as .xlsx.', 'file');
  }
}

function findManagers(rows: Row[]) {
  const all = [...known, ...rows.map(({ code, name }) => ({ code, name }))];
  for (const row of rows) {
    if (!row.managerText) continue;
    const add = (code: string, text: string) => row.line.problems.push({ column: 'Manager', code, text, kind: 'ERROR' });
    const byCode = all.find((entry) => entry.code && same(entry.code) === same(row.managerText));
    const byName = all.filter((entry) => same(entry.name) === same(row.managerText));
    if (!byCode && byName.length > 1) add('MANAGER_UNCLEAR', `${byName.length} people are called ${row.managerText}. Type the employee number.`);
    else if (!byCode && byName.length === 0) add('MANAGER_UNKNOWN', 'Nobody has this number or name. Check it, or add the person to the file.');
    else row.manager = same((byCode ?? byName[0]).code || (byCode ?? byName[0]).name);
  }
  const keyOf = (row: Row) => same(row.code || row.name);
  const above = new Map(rows.map((row) => [keyOf(row), row.manager]));
  for (const row of rows) {
    let next = row.manager;
    for (let steps = 0; next && steps < rows.length; steps += 1) {
      if (next === keyOf(row)) { row.line.problems.push({ column: 'Manager', code: 'MANAGER_LOOP', text: 'These people report to each other in a circle. Change one of them.', kind: 'ERROR' }); break; }
      next = above.get(next) ?? null;
    }
  }
}

const REQUIRED: readonly ColumnName[] = ['Full name', 'Joining day'];

export async function checkImport(file: File): Promise<Checked> {
  const { excel, id, sheet } = await readFile(file);
  const range = excel.utils.decode_range(sheet?.['!ref'] ?? 'A1');
  const at = (row: number, column: number): CellObject | undefined => sheet?.[excel.utils.encode_cell({ r: row, c: column })];

  const columnOf = new Map<ColumnName, number>();
  const head: ImportRow = { row: 1, name: null, employeeCode: null, problems: [] };
  const headError = (column: string | null, code: string, text: string) => head.problems.push({ column, code, text, kind: 'ERROR' });
  for (let column = range.s.c; column <= range.e.c; column += 1) {
    const header = String(at(0, column)?.v ?? '').trim();
    if (!header) continue;
    const found = COLUMNS.find((entry) => same(entry.name) === same(header).replace(/'/g, '’'));
    if (!found) headError(header, 'UNKNOWN_COLUMN', 'This column is not in the template. Delete it, or use the name of the template.');
    else if (columnOf.has(found.name)) headError(header, 'COLUMN_TWICE', 'This column is there twice. Delete one.');
    else columnOf.set(found.name, column);
  }
  for (const name of REQUIRED) if (!columnOf.has(name)) headError(name, 'COLUMN_MISSING', 'This column is needed. Take it from the template.');

  const rows: Row[] = [];
  for (let r = 1; r <= range.e.r; r += 1) {
    const filled = [...columnOf.values()].some((column) => { const cell = at(r, column); return cell && (cell.t === 'e' || cell.f || String(cell.v ?? '').trim()); });
    if (filled) rows.push(checkRow(r, (name) => (columnOf.has(name) ? at(r, columnOf.get(name)!) : undefined)));
  }
  if (rows.length > MOST_PEOPLE) throw refusal('TOO_MANY_PEOPLE', `This file has ${rows.length} people. Use at most ${MOST_PEOPLE} in one file.`, 'file');
  if (rows.length === 0 && head.problems.length === 0) throw refusal('NO_PEOPLE', 'There is nobody in this file. Fill in one row for each person.', 'file');

  function checkRow(r: number, cell: (name: ColumnName) => CellObject | undefined): Row {
    const problems: ImportProblem[] = [];
    const say = (kind: ImportProblem['kind']) => (column: ColumnName, code: string, text: string) => { problems.push({ column, code, text, kind }); };
    const error = say('ERROR');
    const warn = say('WARNING');
    const value = (column: ColumnName, get: (from: CellObject | undefined) => string, whenEmpty?: () => void) => {
      try {
        const text = get(cell(column));
        if (!text) whenEmpty?.();
        return text;
      } catch (err) {
        if (!(err instanceof CellProblem)) throw err;
        error(column, err.code, err.message);
        return '';
      }
    };
    const day = (from: CellObject | undefined) => dayOf(from, excel);
    const upTo = (column: ColumnName, text: string, most: number) => { if (text.length > most) error(column, 'TOO_LONG', `Use at most ${most} characters.`); };

    const code = value('Employee number', textOf);
    if (/^example/i.test(code)) error('Employee number', 'EXAMPLE_ROW', 'This is the example of the template. Delete the row.');
    else if (known.some((entry) => same(entry.code) === same(code))) error('Employee number', 'NUMBER_TAKEN', 'Somebody has this number already. The file adds only new people.');
    upTo('Employee number', code, 30);
    const name = value('Full name', textOf, () => error('Full name', 'NEEDED', 'Type the full name.'));
    upTo('Full name', name, 150);
    if (name && known.some((entry) => same(entry.name) === same(name))) warn('Full name', 'SAME_NAME', 'Somebody with this name is here already. Check that it is another person.');

    const relative = value('Father’s or husband’s name', textOf);
    const relation = value('Father or husband', textOf);
    if (Boolean(relative) !== Boolean(relation)) error(relative ? 'Father or husband' : 'Father’s or husband’s name', 'BOTH_NEEDED', 'Fill in both columns, or neither.');
    for (const [column, words] of Object.entries(WORDS) as [ColumnName, readonly string[]][]) {
      const word = value(column, textOf);
      if (word && !words.some((entry) => same(entry) === same(word))) error(column, 'UNKNOWN_WORD', `Type ${words.slice(0, -1).join(', ')} or ${words.at(-1)}.`);
    }

    const joining = value('Joining day', day, () => error('Joining day', 'NEEDED', 'Type the joining day.'));
    if (joining > addDays(TODAY, 365)) error('Joining day', 'TOO_LATE', `Type a day up to ${formatDay(addDays(TODAY, 365))}.`);
    const birth = value('Date of birth', day, () => warn('Date of birth', 'NO_BIRTH_DATE', 'No date of birth. You can add it later.'));
    if (birth && birth > yearsBefore(joining || TODAY, 14)) error('Date of birth', 'TOO_YOUNG', 'This person is under 14 on the joining day.');
    else if (birth > yearsBefore(TODAY, 18)) warn('Date of birth', 'UNDER_18', 'This person is under 18. Other rules hold for them.');

    const mobile = value('Mobile number', mobileOf, () => warn('Mobile number', 'NO_MOBILE', 'No mobile number. This person cannot use the phone app.'));
    const email = value('Email', textOf);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) error('Email', 'BAD_EMAIL', 'Type an email address, such as name@example.com.');
    const pan = value('PAN', textOf);
    if (pan && !/^[A-Z]{5}\d{4}[A-Z]$/i.test(pan)) error('PAN', 'BAD_PAN', 'Type five letters, four digits and a letter.');
    value('PF number', (from) => digitsOf(from, [12], 'Type the 12 digits of the UAN.'));
    value('ESI number', (from) => digitsOf(from, [10], 'Type 10 digits.'));
    value('Aadhaar last four digits', (from) => digitsOf(from, [4], 'Type only the last four digits.'));

    const shop = value('Shop', textOf, () => warn('Shop', 'NO_SHOP', 'No shop. You can choose it later.'));
    if (shop && !SHOPS.includes(same(shop))) error('Shop', 'SHOP_UNKNOWN', 'No shop has this name. Type it as on the website.');
    upTo('Designation', value('Designation', textOf), 100);
    for (const column of ['Address', 'Emergency contact'] as const) value(column, textOf);
    const managerText = value('Manager', textOf, () => warn('Manager', 'NO_MANAGER', 'No manager. HR decides about this person’s requests.'));
    return { line: { row: r + 1, name: name || null, employeeCode: code || null, problems }, code, name, mobile, department: value('Department', textOf), managerText, manager: null };
  }

  for (const row of rows) {
    if (row.code && rows.some((other) => other !== row && same(other.code) === same(row.code))) row.line.problems.push({ column: 'Employee number', code: 'NUMBER_TWICE', text: 'This number is in the file twice.', kind: 'ERROR' });
    if (!row.mobile) continue;
    const twin = rows.find((other) => other !== row && other.mobile === row.mobile);
    const owner = known.find((entry) => entry.mobile === row.mobile);
    if (twin) row.line.problems.push({ column: 'Mobile number', code: 'MOBILE_TWICE', text: `Row ${twin.line.row} has the same number.`, kind: 'WARNING' });
    if (owner) row.line.problems.push({ column: 'Mobile number', code: 'MOBILE_TAKEN', text: `${owner.name} has this number.`, kind: 'WARNING' });
  }
  findManagers(rows);
  if (savedFiles.has(id)) head.problems.push({ column: null, code: 'SAME_FILE', text: 'This file was saved before.', kind: 'WARNING' });

  const lines = [...(head.problems.length ? [head] : []), ...rows.map((row) => row.line)];
  const count = (kind: ImportProblem['kind']) => lines.reduce((sum, line) => sum + line.problems.filter((problem) => problem.kind === kind).length, 0);
  const newDepartments = [...new Map(rows.filter((row) => row.department && !departments.some((entry) => same(entry) === same(row.department))).map((row) => [same(row.department), row.department])).values()];
  const result = { people: rows.length, errors: count('ERROR'), warnings: count('WARNING'), newDepartments, rows: lines };
  return { checked: fingerprint(new TextEncoder().encode(id + JSON.stringify(result))), ...result };
}

export async function saveImport({ file, checked, key }: SaveImport): Promise<Saved> {
  const { excel, id, sheet } = await readFile(file);
  const before = savedKeys.get(key);
  if (before && before.file !== id) throw refusal('KEY_USED', 'Something went wrong. Check the file again.');
  if (before) return before.saved;
  const now = await checkImport(file);
  if (now.checked !== checked) throw refusal('CHECK_AGAIN', 'Something changed here since the check. Look at the new result.', undefined, { checked: now });
  if (now.errors) throw refusal('HAS_ERRORS', 'Correct the errors in the file first.');

  const mobiles = excel.utils.sheet_to_json<Record<string, unknown>>(sheet, { raw: true, defval: '' }).map((row) => String(row['Mobile number'] ?? '').replace(/\D/g, '').slice(-10));
  let last = Math.max(...known.map((entry) => Number(/(\d+)$/.exec(entry.code)?.[1] ?? 0)));
  const added = now.rows.filter((row) => row.name).map((row, index) => ({ code: row.employeeCode ?? '', name: row.name!, mobile: mobiles[index] ?? '' }));
  // The typed numbers first, the others after the highest.
  for (const { code } of added) last = Math.max(last, Number(/^EMP-(\d+)$/.exec(code)?.[1] ?? 0));
  for (const person of added) if (!person.code) person.code = `EMP-${String(++last).padStart(5, '0')}`;
  known.push(...added);
  departments.push(...now.newDepartments);
  savedFiles.add(id);
  const saved = { people: added.length, departments: now.newDepartments.length, firstCode: added[0].code, lastCode: added.at(-1)!.code };
  savedKeys.set(key, { file: id, saved });
  return saved;
}

type Cell = string | { t: 'n'; v: number };
async function workbook(rows: Cell[][], more: [name: string, rows: string[][]][] = []): Promise<Blob> {
  const excel = await import('xlsx');
  const book = excel.utils.book_new();
  for (const [name, content] of [['Employees', rows], ...more] as [string, Cell[][]][]) {
    const sheet = excel.utils.aoa_to_sheet(content);
    sheet['!cols'] = content[0].map((_, column) => ({ wch: Math.min(50, Math.max(...content.map((row) => String(row[column] ?? '').length)) + 2) }));
    excel.utils.book_append_sheet(book, sheet, name);
  }
  return new Blob([excel.write(book, { type: 'array', bookType: 'xlsx' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const headers = COLUMNS.map((column) => column.name);
export const importTemplate = () => workbook([[...headers], COLUMNS.map((column) => column.example)], [
  ['Shops and departments', [['Shops', 'Departments'], ...Array.from({ length: Math.max(departments.length, sample.shops().length) }, (_, index) => [sample.shops()[index]?.name ?? '', departments[index] ?? ''])]],
  ['How to', [['Column', 'What to type'], ...COLUMNS.map((column) => [column.name, column.about])]],
]);

/** 50 people with three errors, two warnings and a new department, to see the page with. Two rows are called Ravi. */
export async function exampleFile(): Promise<File> {
  const first = ['Asha', 'Bala', 'Chitra', 'Dinesh', 'Eswari', 'Farook', 'Geetha', 'Hari', 'Indira', 'Jeeva'];
  const second = ['Murugan', 'Selvam', 'Prakash', 'Devi', 'Kannan'];
  const rows = Array.from({ length: 50 }, (_, index): Partial<Record<ColumnName, Cell>> => ({
    'Full name': `${first[index % 10]} ${second[Math.floor(index / 10)]}`, 'Date of birth': `1${index % 10}/0${(index % 9) + 1}/199${index % 10}`,
    'Mobile number': `98400${String(10000 + index)}`, 'Joining day': '01/12/2026', Shop: 'Anna Nagar shop', Department: index % 7 ? 'sales ' : 'Packing', Manager: 'EMP-00002',
  }));
  const at = (row: number) => rows[row - 2];
  at(7)['Joining day'] = '13/25/2026';
  at(20)['Full name'] = 'Ravi';
  at(21)['Full name'] = 'Ravi';
  at(12).Manager = 'Ravi';
  at(30)['Mobile number'] = { t: 'n', v: 984001002 };
  at(41)['Mobile number'] = at(3)['Mobile number'];
  return new File([await workbook([[...headers], ...rows.map((row) => headers.map((header) => row[header] ?? ''))])], 'new-people.xlsx');
}

resetImport();
