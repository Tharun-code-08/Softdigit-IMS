import type { SheetCell } from '../../common/spreadsheets/first-sheet';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { checkOpening, openingTypes, type OpeningCompany, type OpeningPerson } from './opening-check';
import { earned, LAW, leaveFrom, leaveType, line, person, rules } from './leave.testing';

type Typed = string | number | SheetCell;
const cell = (typed: Typed): SheetCell | undefined => (typeof typed === 'object' ? typed : typed === '' ? undefined : { kind: typeof typed === 'number' ? 'number' : 'text', text: String(typed) });
const sheet = (...rows: Typed[][]) => rows.map((row) => row.map(cell));

const works = (id: string, employeeCode: string, name: string, more: Parameters<typeof person>[0] = {}): OpeningPerson => ({ ...person(more), id, employeeCode, name });
const asha = works('asha', 'EMP-00012', 'Asha Rao');
const COMPANY: OpeningCompany = {
  start: leaveFrom('2027-01-01'), law: LAW, own: ['hr'], closed: new Map(),
  types: [earned(), leaveType(), leaveType({ id: 'interns', kind: 'OTHER', name: 'Study leave' }, rules({ forWhom: ['INTERN'] }))],
  people: [
    asha, works('hr', 'EMP-00001', 'Meena Iyer'), works('left', 'EMP-00005', 'Joseph Paul', { left: '2026-12-31' }), works('joins', 'EMP-00020', 'Bala Kumar', { joined: '2027-01-02' }),
    works('low', 'kk-1', 'Kumar'), works('high', 'KK-1', 'Kavitha'), works('intern', 'EMP-00030', 'Chitra Devi', { jobLines: [{ validFrom: null, employmentType: 'INTERN' }] }),
  ],
};
const HEADER = ['Employee number', 'Name', 'Earned leave', 'Casual leave', 'Study leave'];
const check = (rows: Typed[][], company: Partial<OpeningCompany> = {}) => checkOpening(sheet(HEADER, ...rows), 'file', { ...COMPANY, ...company });
type Checked = ReturnType<typeof checkOpening>;
const codesOf = ({ result }: Checked) =>
  result.rows.flatMap(({ row, problems }) => problems.map(({ column, code, kind }) => `${row} ${column}: ${code}${kind === 'WARNING' ? ' (warning)' : ''}`));
const textOf = ({ result }: Checked) => result.rows.flatMap(({ problems }) => problems.map(({ text }) => text));
const numbers = ({ people }: Checked) => people.map(({ employeeId, days }) => [employeeId, Object.fromEntries(days)]);

describe('a file with opening balances', () => {
  it('says how many days each person has of each type that is for them', () => {
    const checked = check([['EMP-00012', 'Asha Rao', 7.5, 3, ''], ['emp-00030', '', '', '0.25', 2]]);
    expect(checked.result).toEqual({
      checked: expect.stringMatching(/^[0-9a-f]{64}$/), people: 2, errors: 0, warnings: 0,
      rows: [{ row: 2, name: 'Asha Rao', employeeCode: 'EMP-00012', problems: [] }, { row: 3, name: null, employeeCode: 'emp-00030', problems: [] }],
    });
    expect(numbers(checked)).toEqual([['asha', { earned: 7.5, casual: 3 }], ['intern', { earned: 0, casual: 0.25, interns: 2 }]]);
  });

  it.each<[string, Typed[], string, string]>([
    ['nobody', ['', 'Asha Rao', 1, 1, ''], 'Employee number: NEEDED', 'Type the employee number.'],
    ['a number nobody has', ['EMP-00099', '', 1, 1, ''], 'Employee number: NUMBER_UNKNOWN', 'Nobody here has this number.'],
    ['a number that two people have, but for their capital letters', ['Kk-1', '', 1, 1, ''], 'Employee number: NUMBER_UNKNOWN', 'Nobody here has this number.'],
    ['somebody who left before', ['EMP-00005', '', 1, 1, ''], 'Employee number: NOT_HERE_THEN', 'Joseph Paul does not work here on 1 January 2027. Delete the row.'],
    ['somebody who joins later', ['EMP-00020', '', 1, 1, ''], 'Employee number: NOT_HERE_THEN', 'Bala Kumar does not work here on 1 January 2027. Delete the row.'],
    ['their own record', ['EMP-00001', '', 1, 1, ''], 'Employee number: OWN_RECORD', 'This is your own record. The Owner enters it. Delete the row.'],
    ['less than nothing', ['EMP-00012', '', -1, 1, ''], 'Earned leave: BAD_DAYS', 'Type a number from 0 to 365 with at most two decimals.'],
    ['more than a year', ['EMP-00012', '', 1, 365.5, ''], 'Casual leave: BAD_DAYS', 'Type a number from 0 to 365 with at most two decimals.'],
    ['three decimals', ['EMP-00012', '', 1, 4.125, ''], 'Casual leave: BAD_DAYS', 'Type a number from 0 to 365 with at most two decimals.'],
    ['words', ['EMP-00012', '', 1, '4 days', ''], 'Casual leave: BAD_DAYS', 'Type a number from 0 to 365 with at most two decimals.'],
    ['what Excel took for a date', ['EMP-00012', '', 1, { kind: 'day', text: '2026-05-01' }, ''], 'Casual leave: BAD_DAYS', 'Type a number from 0 to 365 with at most two decimals.'],
    ['a type that is not for them', ['EMP-00012', '', 1, 1, 2], 'Study leave: NOT_FOR_THEM', 'This type is not for this person. Leave it empty.'],
  ])('finds %s', (_what, row, code, text) => {
    const checked = check([row]);
    expect([codesOf(checked), textOf(checked)]).toEqual([[`2 ${code}`], [text]]);
  });

  it('finds a person who is there twice, however the number is typed', () => {
    const checked = check([['EMP-00012', '', 1, 1, ''], ['KK-1', '', 1, 1, ''], ['emp-00012', '', 1, 1, '']]);
    expect(codesOf(checked)).toEqual(['2 Employee number: NUMBER_TWICE', '4 Employee number: NUMBER_TWICE']);
    expect(textOf(checked)[0]).toBe('This number is in the file twice.');
  });

  it('warns of another name, and of more earned leave than people can save up', () => {
    const checked = check([['EMP-00012', 'Asha Kumar', 45.5, 60, ''], ['KK-1', ' KAVITHA', 45, 60, '']]);
    expect([codesOf(checked), textOf(checked)]).toEqual([
      ['2 Name: OTHER_NAME (warning)', '2 Earned leave: OVER_LIMIT (warning)'],
      ['EMP-00012 is Asha Rao here.', 'More than the 45 days the law lets people save up. They are taken as they are.'],
    ]);
    expect(numbers(checked)[0]).toEqual(['asha', { earned: 45.5, casual: 60 }]);
  });

  it('takes numbers as they are typed, as text, and as a formula leaves them', () => {
    const days = (typed: Typed) => numbers(check([['EMP-00012', '', 0, typed, '']]))[0][1];
    for (const typed of [4.2, '4.2', '4.20', { kind: 'number', text: '4.199999999999999' }] as const) expect(days(typed)).toEqual({ earned: 0, casual: 4.2 });
    expect([days('.5'), days(0), days('')]).toEqual([{ earned: 0, casual: 0.5 }, { earned: 0, casual: 0 }, { earned: 0, casual: 0 }]);
  });

  it('needs a column for each type, and no other', () => {
    const checked = checkOpening(sheet(['employee number', 'Earned leave', 'Study leave', 'Sick leave'], ['EMP-00012', 1, '', 3]), 'file', COMPANY);
    expect(codesOf(checked)).toEqual(['1 Sick leave: UNKNOWN_COLUMN', '1 Casual leave: COLUMN_MISSING']);
    // Without the numbers nobody can be found, and the rows are not to blame.
    expect(codesOf(checkOpening(sheet(['Name', 'Earned leave', 'Casual leave', 'Study leave'], ['Asha Rao', 1, 1, '']), 'file', COMPANY))).toEqual(['1 Employee number: COLUMN_MISSING']);
  });

  it('is refused without people', () => {
    expect(() => check([])).toThrow(expect.objectContaining({ response: expect.objectContaining({ code: 'NO_PEOPLE' }) }));
  });
});

describe('a second file', () => {
  const taken = (days: number) => [line('2027-10-01', 'OPENING', 10, { key: 'OPENING' }), line('2027-11-02', 'ADJUSTED', -days)];
  const second = (days: number, lines = taken(7)) => check([['EMP-00012', '', 1, days, '']], { start: leaveFrom('2027-10-01'), people: [{ ...asha, lines }] });

  it('takes the place of the first one, as long as no balance falls below zero', () => {
    const refused = second(6.99);
    expect([codesOf(refused), textOf(refused)]).toEqual([['2 Casual leave: TOO_LOW'], ['At least 7 days. Otherwise a balance falls below zero.']]);
    expect(textOf(second(0, taken(1)))).toEqual(['At least 1 day. Otherwise a balance falls below zero.']);
    for (const days of [7, 10, 12]) expect(second(days).result.errors).toBe(0);
  });

  it('takes back the days of a type that is for others by now', () => {
    const days = (count: number) => [line('2027-01-01', 'OPENING', count, { typeId: 'interns', key: 'OPENING' })];
    const third = (typed: Typed, lines = days(5)) => check([['EMP-00012', '', 1, 1, typed]], { people: [{ ...asha, lines }] });
    // Nothing typed is 0, as for every type, and the number from before can stay.
    expect([third(''), third(0), third(5)].map((checked) => [codesOf(checked), numbers(checked)[0][1]])).toEqual([0, 0, 5].map((interns) => [[], { earned: 1, casual: 1, interns }]));
    expect(codesOf(third(5.5))).toEqual(['2 Study leave: NOT_FOR_THEM']);
    // Two are used: then 2 is the way out.
    const used = [...days(5), line('2027-03-08', 'TAKEN', -2, { typeId: 'interns' })];
    expect([textOf(third('', used)), textOf(third(2, used))]).toEqual([['At least 2 days. Otherwise a balance falls below zero.'], []]);
  });

  it('takes back the days of somebody who joined after the first day, by a corrected joining day', () => {
    const later = (typed: Typed, saved = 5) => check([['EMP-00012', '', typed, '', '']], { people: [{ ...works('asha', 'EMP-00012', 'Asha Rao', { joined: '2027-01-15' }), lines: [line('2027-01-01', 'OPENING', saved, { typeId: 'earned', key: 'OPENING' })] }] });
    for (const days of [0, 5]) expect([codesOf(later(days)), numbers(later(days))]).toEqual([[], [['asha', { earned: days }]]]);
    expect(codesOf(later(6))).toEqual(['2 Earned leave: NOT_FOR_THEM']);
  });

  it('is checked at once also after two years, whether the numbers stay, go up or go down', () => {
    const days = Array.from({ length: 24 }, (_, month) => line(formatDay(new Date(Date.UTC(2027, month, 8))), 'TAKEN', -1));
    const lines = ['earned', 'casual'].flatMap((typeId) => [line('2027-01-01', 'OPENING', 20, { typeId, key: 'OPENING' }), ...days.map((one) => ({ ...one, typeId }))]);
    const people = Array.from({ length: 500 }, (_, i) => ({ ...asha, id: `${i}`, employeeCode: `E${i}`, lines }));
    const began = performance.now();
    const { result } = check(people.map(({ employeeCode }, i) => [employeeCode, '', 19 + (i % 3), 19, '']), { people });
    expect([result.people, result.errors]).toEqual([500, 0]);
    // A rough limit for a busy computer. Everybody waits for it, and with the smallest number of each cell it takes three times as long as this.
    expect(performance.now() - began).toBeLessThan(5000);
  });
});

describe('people with a closed month', () => {
  const saved = (days: number) => ['earned', 'casual'].map((typeId) => line('2027-01-01', 'OPENING', days, { typeId, key: 'OPENING' }));
  const people = [asha, { ...works('bala', 'EMP-2', 'Bala Kumar'), lines: saved(5) }, { ...works('devi', 'EMP-3', 'Devi'), lines: saved(5) }, works('ravi', 'EMP-4', 'Ravi'), works('open', 'EMP-5', 'Kavitha')];
  const closed = new Map([['asha', { month: '2027-01-01', isPaid: false, onlyOwnerKnows: false }], ['bala', { month: '2027-01-01', isPaid: true, onlyOwnerKnows: false }], ['devi', { month: '2027-01-01', isPaid: false, onlyOwnerKnows: false }], ['ravi', { month: '2027-01-01', isPaid: false, onlyOwnerKnows: false }]]);

  it('are all named at once, each in one row, but not where the number stays or the first one is 0', () => {
    const checked = check([['EMP-00012', '', 7, 3, ''], ['EMP-2', '', 5, 6, ''], ['EMP-3', '', 5, 5, ''], ['EMP-4', '', 0, '', ''], ['EMP-5', '', 7, 3, '']], { people, closed });
    expect(codesOf(checked)).toEqual(['2 Employee number: MONTH_LOCKED', '3 Employee number: MONTH_PAID']);
    expect(textOf(checked)).toEqual([
      'January 2027 is closed and keeps what Asha Rao had left then. Open the month again first, or delete the row and use "Add or take days" instead.',
      'January 2027 is closed and keeps what Bala Kumar had left then. Delete the row and use "Add or take days" instead.',
    ]);
  });

  it('say nothing of pay that only the Owner knows of', () => {
    const checked = check([['EMP-2', '', 5, 6, '']], { people, closed: new Map([['bala', { month: '2027-01-01', isPaid: true, onlyOwnerKnows: true }]]) });
    expect(codesOf(checked)).toEqual(['2 Employee number: MONTH_LOCKED']);
  });
});

describe('what the check stands for', () => {
  const row: Typed[] = ['EMP-00012', 'Asha Rao', 7.5, 3, ''];
  const { checked } = check([row]).result;

  it('is the same for the same file and the same company', () => {
    expect(check([row]).result.checked).toBe(checked);
  });

  it.each<[string, () => Checked]>([
    ['another file', () => checkOpening(sheet(HEADER, row), 'another file', COMPANY)],
    ['another first day of leave', () => check([row], { start: leaveFrom('2027-02-01') })],
    ['another name of a type', () => check([row], { types: COMPANY.types.map((type) => (type.id === 'casual' ? { ...type, name: 'Casual days' } : type)) })],
    ['two types that have changed their names', () => check([row], { types: [leaveType({ name: 'Earned leave' }), { ...earned(), name: 'Casual leave' }, COMPANY.types[2]] })],
    ['a number that was typed in since', () => check([row], { people: [{ ...asha, lines: [line('2027-01-01', 'OPENING', 3, { key: 'OPENING' })] }] })],
    ['a month that was closed since', () => check([row], { closed: new Map([['asha', { month: '2027-01-01', isPaid: false, onlyOwnerKnows: false }]]) })],
    ['somebody else with the same number and name', () => check([row], { people: [{ ...asha, id: 'another' }] })],
  ])('is something else with %s', (_what, other) => {
    expect(other().result.checked).not.toBe(checked);
  });
});

it('a type has a column when its days are counted, it is in use, and it has rules on the first day of leave', () => {
  const types = [
    earned(), leaveType({ kind: 'UNPAID', name: 'Unpaid' }), leaveType({ archived: true, name: 'Archived' }),
    leaveType({ name: 'New then' }, rules({}, '2027-01-01')), leaveType({ name: 'New later' }, rules({}, '2027-01-02')),
    leaveType({ name: 'Back then', restoredOn: parseDay('2027-01-01') }), leaveType({ name: 'Back later', restoredOn: parseDay('2027-01-02') }),
  ];
  expect(openingTypes(types, leaveFrom('2027-01-01')).map(({ name }) => name)).toEqual(['Earned leave', 'New then', 'Back then']);
});
