import type { SheetCell } from '../../common/spreadsheets/first-sheet';
import { parseDay } from '../payroll/pay-lines';
import { checkFile, type Company } from './import-check';
import type { ColumnName } from './import-columns';

const day = (text: string): SheetCell => ({ kind: 'day', text });
const BROKEN: SheetCell = { kind: 'broken', text: '' };
const MERGED: SheetCell = { kind: 'merged', text: '' };
const seven: SheetCell = { kind: 'number', text: '7', format: '"EMP"000' };
type Typed = string | number | SheetCell;
const cell = (typed: Typed): SheetCell | undefined => (typeof typed === 'object' ? typed : typed === '' ? undefined : { kind: typeof typed === 'number' ? 'number' : 'text', text: String(typed) });
const sheet = (headers: string[], ...rows: Typed[][]) => [headers, ...rows].map((row) => row.map(cell));

const works = { joiningDate: null, exitDate: null, status: 'ACTIVE' as const, isActive: true };
const COMPANY: Company = {
  today: parseDay('2026-12-24'), mayPrivate: true, canNumber: true, wasSaved: false,
  people: [
    { ...works, id: 'meena', employeeCode: 'EMP-00002', name: 'Meena Iyer', phone: '+91 98400 12345' },
    { ...works, id: 'ravi-1', employeeCode: 'EMP-00003', name: 'Ravi', phone: null },
    { ...works, id: 'ravi-2', employeeCode: 'EMP-00004', name: 'ravi', phone: null },
    { ...works, id: 'left', employeeCode: 'EMP-00005', name: 'Joseph Paul', phone: null, exitDate: parseDay('2026-11-30'), status: 'EXITED', isActive: false },
  ],
  shops: [{ id: 'anna', name: 'Anna Nagar shop', isOpen: true }, { id: 'twin-1', name: 'Depot', isOpen: true }, { id: 'twin-2', name: 'depot', isOpen: true }, { id: 'closed', name: 'T. Nagar shop', isOpen: false }],
  departments: [{ id: 'sales', name: 'Sales', isActive: true }, { id: 'old', name: 'Tailoring', isActive: false }],
};
/** Without a warning, so a test sees only what it is about. */
const GOOD: Partial<Record<ColumnName, Typed>> = { 'Full name': 'Priya Raman', 'Joining day': '04/03/2024', 'Date of birth': '14/08/1996', 'Mobile number': '9000000142', Shop: 'Anna Nagar shop', Manager: 'EMP-00002' };
const check = (cells: Partial<Record<ColumnName, Typed>>, company: Partial<Company> = {}) => {
  const typed = { ...GOOD, ...cells };
  return checkFile(sheet(Object.keys(typed), Object.values(typed)), 'file', { ...COMPANY, ...company });
};
const codesOf = ({ result }: ReturnType<typeof checkFile>) => result.rows.flatMap(({ row, problems }) => problems.map(({ column, code, kind }) => `${row} ${column}: ${code}${kind === 'WARNING' ? ' (warning)' : ''}`));
/** Many people who differ only in what is given. */
const people = (headers: ColumnName[], ...rows: Typed[][]) => {
  const same = Object.keys(GOOD).filter((name) => !headers.includes(name as ColumnName) && name !== 'Mobile number') as ColumnName[];
  return checkFile(sheet([...headers, 'Mobile number', ...same], ...rows.map((row, place) => [...row, `90000001${String(place).padStart(2, '0')}`, ...same.map((name) => GOOD[name]!)])), 'file', COMPANY);
};

describe('one row', () => {
  it('says what is saved', () => {
    const { people: [person], result } = check({
      'Employee number': 'KK-7', 'Father’s or husband’s name': 'Raman  K', 'Father or husband': 'father', Gender: 'FEMALE', Email: 'Priya@Example.com', Address: '12 Example Street\nChennai', 'Emergency contact': 'Raman K',
      PAN: 'abcde 1234 f', 'PF number': 100200300400, 'ESI number': '31-0012-3456', 'Aadhaar last four digits': '0142', Department: ' sales ', Designation: 'Sales Associate', 'Employment type': 'part time', 'Legal group': 'Worker', Apprentice: 'Yes',
      'Joining day': day('2024-03-04'), 'Mobile number': '+91 90000 00142',
    });
    expect(result).toMatchObject({ people: 1, errors: 0, warnings: 0, newDepartments: [], rows: [{ row: 2, name: 'Priya Raman', employeeCode: 'KK-7', problems: [] }] });
    expect(person).toEqual({
      employeeCode: 'KK-7', name: 'Priya Raman', fatherOrHusbandName: 'Raman K', fatherOrHusband: 'FATHER', gender: 'Female', dateOfBirth: parseDay('1996-08-14'), phone: '9000000142', email: 'priya@example.com',
      address: '12 Example Street\nChennai', emergencyContact: 'Raman K', numbers: { panNumber: 'ABCDE1234F', uanNumber: '100200300400', esiNumber: '3100123456', aadhaarLast4: '0142' }, joiningDate: parseDay('2024-03-04'),
      shopId: 'anna', department: { id: 'sales', name: 'Sales' }, designation: 'Sales Associate', manager: { id: 'meena' }, employmentType: 'PART_TIME', legalGroup: 'WORKER', apprentice: true,
    });
  });

  it('takes what the template says for empty cells', () => {
    const { people: [person] } = checkFile(sheet(['Full name', 'Joining day'], ['Priya Raman', '04/03/2024']), 'file', COMPANY);
    expect(person).toMatchObject({ employeeCode: null, employmentType: 'FULL_TIME', legalGroup: null, apprentice: false, shopId: null, department: null, manager: null, numbers: {} });
  });

  it.each<[string, Partial<Record<ColumnName, Typed>>, string[]]>([
    ['a name that is missing', { 'Full name': '' }, ['Full name: NEEDED']],
    ['an employee number that looks like more than it is', { 'Employee number': seven }, ['Employee number: NOT_TEXT']],
    ['a manager who is typed the same way', { Manager: seven }, ['Manager: NOT_TEXT']],
    ['the rest of a merged cell', { Shop: MERGED }, ['Shop: MERGED']],
    ['a joining day that is missing', { 'Joining day': '' }, ['Joining day: NEEDED']],
    ['the month before the day', { 'Joining day': '12/13/2026' }, ['Joining day: BAD_DATE']],
    ['a day that does not exist', { 'Joining day': '31/02/2026' }, ['Joining day: BAD_DATE']],
    ['a number where a day belongs', { 'Joining day': 46367 }, ['Joining day: BAD_DATE']],
    ['a day before 1900', { 'Date of birth': '01/01/0096' }, ['Date of birth: BAD_DATE']],
    ['the last day that is allowed', { 'Joining day': '24/12/2027' }, []],
    ['a day later than that', { 'Joining day': '25/12/2027' }, ['Joining day: TOO_LATE']],
    ['somebody under 14 on the joining day', { 'Date of birth': '05/03/2010' }, ['Date of birth: UNDER_14']],
    ['somebody who was 14 then and is 16 now', { 'Date of birth': '04/03/2010' }, ['Date of birth: UNDER_18 (warning)']],
    ['a relative without saying who', { 'Father’s or husband’s name': 'Raman K' }, ['Father or husband: BOTH_NEEDED']],
    ['a relative without a name', { 'Father or husband': 'Father' }, ['Father’s or husband’s name: BOTH_NEEDED']],
    ['another word than the template has', { Gender: 'F' }, ['Gender: UNKNOWN_WORD']],
    ['a long text instead of a word', { Gender: 'Female '.repeat(50) }, ['Gender: UNKNOWN_WORD']],
    ['a mobile number that lost its zero', { 'Mobile number': 900000142 }, ['Mobile number: NOT_TEXT']],
    ['a mobile number with the country', { 'Mobile number': 919000000142 }, []],
    ['a landline', { 'Mobile number': '04424641234' }, ['Mobile number: BAD_MOBILE']],
    ['no mobile number', { 'Mobile number': '' }, ['Mobile number: NO_MOBILE (warning)']],
    ['a mobile number somebody has', { 'Mobile number': '9840012345' }, ['Mobile number: MOBILE_TAKEN (warning)']],
    ['an email without a place', { Email: 'priya' }, ['Email: BAD_EMAIL']],
    ['a whole Aadhaar number', { 'Aadhaar last four digits': '123412341234' }, ['Aadhaar last four digits: BAD_NUMBER']],
    ['a whole Aadhaar number, as a number', { 'Aadhaar last four digits': 123412341234 }, ['Aadhaar last four digits: BAD_NUMBER']],
    ['the four digits without their zero', { 'Aadhaar last four digits': 142 }, ['Aadhaar last four digits: NOT_TEXT']],
    ['a PF number that Excel has rounded', { 'PF number': { kind: 'number', text: '1.2e+21' } }, ['PF number: BAD_NUMBER']],
    ['a PAN of another form', { PAN: 'ABCD12345F' }, ['PAN: BAD_PAN']],
    ['a cell with an error', { Designation: BROKEN }, ['Designation: BAD_CELL']],
    ['a needed cell with an error', { 'Full name': BROKEN }, ['Full name: BAD_CELL']],
    ['a text that Excel took for a day', { Designation: day('2024-12-01') }, ['Designation: NOT_TEXT']],
    ['a text that is too long', { Designation: 'x'.repeat(101) }, ['Designation: TOO_LONG']],
    ['an employee number that is there', { 'Employee number': 'emp-00005' }, ['Employee number: NUMBER_TAKEN']],
    ['the example of the template', { 'Employee number': 'Example 1' }, ['Employee number: EXAMPLE_ROW']],
    ['a name that is there', { 'Full name': 'meena iyer' }, ['Full name: SAME_NAME (warning)']],
    ['a shop nobody knows', { Shop: 'Adyar shop' }, ['Shop: SHOP_UNKNOWN']],
    ['a name that two shops have', { Shop: 'DEPOT' }, ['Shop: SHOP_UNCLEAR']],
    ['a shop of others', { Shop: 'T. Nagar shop' }, ['Shop: SHOP_NOT_YOURS']],
    ['no shop', { Shop: '' }, ['Shop: NO_SHOP (warning)']],
    ['a department in the archive', { Department: 'tailoring' }, ['Department: DEPARTMENT_ARCHIVED']],
    ['no manager', { Manager: '' }, ['Manager: NO_MANAGER (warning)']],
    ['a manager nobody knows', { Manager: 'Somebody' }, ['Manager: MANAGER_UNKNOWN']],
    ['a manager who has left', { Manager: 'Joseph Paul' }, ['Manager: MANAGER_LEFT']],
    ['a name that two managers have', { Manager: 'Ravi' }, ['Manager: MANAGER_UNCLEAR']],
    ['nobody but themselves as the manager', { Manager: 'Priya Raman' }, ['Manager: MANAGER_LOOP']],
  ])('finds %s', (_what, cells, problems) => {
    expect(codesOf(check(cells))).toEqual(problems.map((problem) => `2 ${problem}`));
  });

  it('says what Excel shows and what the cell holds', () => {
    expect(check({ 'Employee number': seven }).result.rows[0].problems[0].text).toBe('Excel shows EMP007 here, but the cell holds 7. Type it as text.');
    expect(check({ 'Employee number': { kind: 'number', text: '7', format: 'General' } }).people[0].employeeCode).toBe('7');
  });

  it('asks for the employee number where nobody can be numbered', () => {
    expect(codesOf(check({}, { canNumber: false }))).toEqual(['2 Employee number: NUMBER_NEEDED']);
    expect(codesOf(check({ 'Employee number': '' }, { canNumber: false }))).toEqual(['2 Employee number: NUMBER_NEEDED']);
    expect(codesOf(check({ 'Employee number': 'KK-7' }, { canNumber: false }))).toEqual([]);
  });

  it('knows names that look the same', () => {
    const shops = [{ id: 'anna', name: 'Anna  Nagar\u00a0shop ', isOpen: true }];
    expect(check({ Shop: 'anna nagar shop' }, { shops }).people[0].shopId).toBe('anna');
    const departments = [{ id: 'old', name: 'Sales', isActive: false }, { id: 'wide', name: 'Sales  team', isActive: true }, { id: 'now', name: 'Sales\u200b', isActive: true }, { id: 'team', name: 'SALES TEAM', isActive: true }];
    expect(check({ Department: 'sales' }, { departments }).people[0].department).toEqual({ id: 'now', name: 'Sales\u200b' });
    expect(check({ Department: 'Sales team' }, { departments }).people[0].department).toEqual({ id: 'team', name: 'SALES TEAM' });
    expect(check({ Department: 'Sales   team' }, { departments: [] }).result.newDepartments).toEqual(['Sales team']);
  });

  it('names no private number without the right to them', () => {
    expect(codesOf(check({ PAN: 'ABCDE1234F' }, { mayPrivate: false }))).toEqual(['2 PAN: NOT_ALLOWED']);
    expect(check({ PAN: 'ABCDE1234F' }, { mayPrivate: false }).people[0].numbers).toEqual({});
    expect(codesOf(check({ PAN: '' }, { mayPrivate: false }))).toEqual([]);
  });
});

describe('the rows together', () => {
  it('finds numbers that are there twice', () => {
    expect(codesOf(people(['Full name', 'Employee number'], ['A One', 'KK-1'], ['B Two', 'kk-1']))).toEqual(['2 Employee number: NUMBER_TWICE', '3 Employee number: NUMBER_TWICE']);
    const twins = checkFile(sheet(Object.keys(GOOD), Object.values(GOOD), Object.values({ ...GOOD, 'Full name': 'B Two' })), 'file', COMPANY);
    expect(twins.result.rows.map(({ problems }) => problems.map(({ text }) => text))).toEqual([['Row 3 has the same number.'], ['Row 2 has the same number.']]);
  });

  it('finds a manager in the file, wherever they stand', () => {
    const { people: [first, second], result } = people(['Full name', 'Employee number', 'Manager'], ['A One', '', 'B Two'], ['B Two', 'KK-2', 'EMP-00002']);
    expect(result.errors).toBe(0);
    expect([first.manager, second.manager]).toEqual([{ place: 1 }, { id: 'meena' }]);
    expect(people(['Full name', 'Employee number', 'Manager'], ['A One', '', 'kk-2'], ['B Two', 'KK-2', 'EMP-00002']).people[0].manager).toEqual({ place: 1 });
  });

  it('takes an employee number before a name', () => {
    expect(people(['Full name', 'Employee number', 'Manager'], ['A One', '', 'EMP-00002'], ['EMP-00002', '', 'EMP-00003']).people[0].manager).toEqual({ id: 'meena' });
  });

  it('tells numbers apart that differ in their capital letters only', () => {
    const twins = [{ ...works, id: 'low', employeeCode: 'kk-1', name: 'Asha', phone: null }, { ...works, id: 'high', employeeCode: 'KK-1', name: 'Bala', phone: null }];
    expect(check({ Manager: 'KK-1' }, { people: twins }).people[0].manager).toEqual({ id: 'high' });
    const { result } = check({ Manager: 'Kk-1' }, { people: twins });
    expect(result.rows[0].problems).toEqual([{ column: 'Manager', code: 'MANAGER_UNCLEAR', kind: 'ERROR', text: 'Two people have this number, one of them with other capital letters. Type it exactly.' }]);
    expect(check({ Manager: 'Kk-1' }, { people: twins.slice(0, 1) }).people[0].manager).toEqual({ id: 'low' });
  });

  it('counts people of the same name here and in the file together', () => {
    expect(codesOf(people(['Full name', 'Manager'], ['Meena Iyer', 'EMP-00002'], ['B Two', 'Meena Iyer']))).toEqual(['2 Full name: SAME_NAME (warning)', '3 Manager: MANAGER_UNCLEAR']);
  });

  it('finds people who report to each other, names them, and nobody below them', () => {
    const checked = people(['Full name', 'Manager'], ['A One', 'B Two'], ['B Two', 'C Three'], ['C Three', 'A One'], ['D Four', 'A One']);
    expect(codesOf(checked)).toEqual(['2 Manager: MANAGER_LOOP', '3 Manager: MANAGER_LOOP', '4 Manager: MANAGER_LOOP']);
    expect(checked.result.rows[0].problems[0].text).toBe('A One reports to B Two, and that leads back to A One. People cannot report to each other in a circle. Change one of them.');
    expect(check({ Manager: 'Priya Raman' }).result.rows[0].problems[0].text).toBe('Nobody can report to themselves. Type another manager.');
  });

  it('lists each new department once, as it is typed first', () => {
    const { result, people: saved } = people(['Full name', 'Department'], ['A One', 'Packing'], ['B Two', 'packing '], ['C Three', 'Sales'], ['D Four', 'Dispatch']);
    expect(result.newDepartments).toEqual(['Packing', 'Dispatch']);
    expect(saved.map(({ department }) => department?.id)).toEqual([null, null, 'sales', null]);
  });
});

describe('the file as a whole', () => {
  const row = Object.values(GOOD);
  const headers = Object.keys(GOOD);

  it('finds the columns by their header, in any order and with any apostrophe', () => {
    const { people: [person], result } = checkFile(sheet(['joining day ', "Father's or husband's name", 'FULL NAME', 'Father or husband'], ['04/03/2024', 'Raman K', 'Priya Raman', 'Father']), 'file', COMPANY);
    expect(result.errors).toBe(0);
    expect(person).toMatchObject({ name: 'Priya Raman', fatherOrHusbandName: 'Raman K' });
  });

  it('refuses columns that would be left out', () => {
    expect(codesOf(checkFile(sheet([...headers, 'Basic pay'], [...row, 14000]), 'file', COMPANY))).toEqual(['1 Basic pay: UNKNOWN_COLUMN']);
    expect(codesOf(checkFile(sheet([...headers, 'full name'], [...row, 'x']), 'file', COMPANY))).toEqual(['1 full name: COLUMN_TWICE']);
    expect(codesOf(checkFile(sheet([...headers, '', ''], [...row, '', 'a note']), 'file', COMPANY))).toEqual(['1 Column H: NO_HEADER']);
    expect(codesOf(checkFile(sheet(['Full name'], ['Priya Raman']), 'file', COMPANY)).filter((code) => !code.includes('warning'))).toEqual(['1 Joining day: COLUMN_MISSING']);
  });

  it('asks for nothing where only the rest of a merged cell stands', () => {
    const result = checkFile(sheet(['Full name', 'Joining day', ''], ['Priya Raman', '04/03/2024', MERGED], [MERGED, MERGED, MERGED]), 'file', COMPANY).result;
    expect(result.rows.map(({ row }) => row)).toEqual([2]);
    expect(checkFile(sheet(['Full name', 'Joining day', MERGED as never], ['Priya Raman', '04/03/2024', 'Chennai']), 'file', COMPANY).result.rows[0]).toMatchObject({ row: 1, problems: [{ code: 'NO_HEADER', column: 'Column C' }] });
  });

  it('skips empty rows, and counts the others as Excel does', () => {
    const { result } = checkFile(sheet(headers, [], row, [], [], Object.values({ ...GOOD, 'Full name': 'B Two', 'Mobile number': '9000000143' })), 'file', COMPANY);
    expect(result.rows.map(({ row }) => row)).toEqual([3, 6]);
  });

  it('refuses a file with nobody in it, or too many', () => {
    expect(() => checkFile(sheet(headers), 'file', COMPANY)).toThrow(expect.objectContaining({ response: expect.objectContaining({ code: 'NO_PEOPLE' }) }));
    expect(() => checkFile([], 'file', COMPANY)).not.toThrow();
    expect(() => checkFile(sheet(headers, ...Array.from({ length: 501 }, () => row)), 'file', COMPANY)).toThrow(expect.objectContaining({ response: expect.objectContaining({ code: 'TOO_MANY_PEOPLE' }) }));
    expect(checkFile(sheet(headers, ...Array.from({ length: 500 }, () => row)), 'file', COMPANY).result.people).toBe(500);
  });

  it('warns of a file that was saved before', () => {
    expect(codesOf(check({}, { wasSaved: true }))).toEqual(['1 null: SAME_FILE (warning)']);
  });

  it('names the file, the result and who is meant by it', () => {
    const { checked } = check({}).result;
    expect(check({}).result.checked).toBe(checked);
    expect(checkFile(sheet(headers, row), 'another file', COMPANY).result.checked).not.toBe(checked);
    expect(check({ Department: 'Packing' }).result.checked).not.toBe(checked);
    // The words of the file and the answer are the same, but the manager is somebody else.
    const byName = check({ Manager: 'Meena Iyer' });
    const other = check({ Manager: 'Meena Iyer' }, { people: COMPANY.people.map((person) => (person.id === 'meena' ? { ...person, id: 'another' } : person)) });
    expect(other.result.rows).toEqual(byName.result.rows);
    expect(other.result.checked).not.toBe(byName.result.checked);
  });
});
