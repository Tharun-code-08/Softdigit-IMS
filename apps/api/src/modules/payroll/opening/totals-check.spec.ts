import { Prisma } from '@prisma/client';
import type { SheetCell } from '../../../common/spreadsheets/first-sheet';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { belongsInTotals, checkTotals, type Totals, type TotalsCompany, type TotalsPerson, wrongTotals } from './totals-check';

type Typed = string | number | SheetCell;
const cell = (typed: Typed): SheetCell | undefined => (typeof typed === 'object' ? typed : typed === '' ? undefined : { kind: typeof typed === 'number' ? 'number' : 'text', text: String(typed) });
const sheet = (...rows: Typed[][]) => rows.map((row) => row.map(cell));
const JANUARY = monthStart('2027-01');

type Texts = Partial<Record<keyof Totals, string | null>>;
const totals = (more: Texts = {}): Totals => {
  const of = { pay: '162000', payWithoutBonus: '150000', incomeTax: '0', lastYearPay: '114000', ptFirstHalf: '690', ptSecondHalf: '0', ...more };
  return Object.fromEntries(Object.entries(of).map(([field, text]) => [field, text === null ? null : new Prisma.Decimal(text)])) as Totals;
};
const works = (id: string, employeeCode: string, name: string, more: Partial<TotalsPerson> = {}): TotalsPerson => ({
  id, employeeCode, name, status: 'ACTIVE', isActive: true, joiningDate: parseDay('2024-03-04'), exitDate: null, notPaidFrom: null, isHidden: false, taxFree: false, saved: null, ...more,
});
const asha = works('asha', 'EMP-00012', 'Asha Rao');
const COMPANY: TotalsCompany = {
  firstMonth: JANUARY, law: PAY_LAW, own: ['hr'], tellsTaxFree: true,
  people: [
    asha, works('hr', 'EMP-00001', 'Meena Iyer'), works('hidden', 'EMP-00002', 'Ravi Shah', { isHidden: true }), works('joins', 'EMP-00020', 'Bala Kumar', { joiningDate: parseDay('2027-01-01') }),
    works('left', 'EMP-00005', 'Joseph Paul', { exitDate: parseDay('2026-12-31'), status: 'EXITED' }), works('partner', 'EMP-00006', 'Chitra Devi', { notPaidFrom: JANUARY }),
    works('free', 'EMP-00030', 'Devi Raman', { taxFree: true }), works('new', 'EMP-00031', 'Esha Nair', { joiningDate: parseDay('2026-06-01') }),
  ],
};
const with_ = (more: Partial<TotalsPerson>): Partial<TotalsCompany> => ({ people: [{ ...asha, ...more }] });
const HEADER = [
  'Employee number', 'Name', 'Salary from April to December 2026', 'Of it without bonus and gratuity', 'Income tax taken from it',
  'Professional tax April to September 2026', 'Professional tax October 2026 to March 2027', 'Salary from April 2025 to March 2026 without bonus and gratuity',
];
const [NUMBER, , PAY, PART, TAX, FIRST, SECOND, LAST] = HEADER;
const ROW: Typed[] = ['EMP-00012', 'Asha Rao', '1,62,000', '1,50,000', 0, 690, 'Not taken yet', '1,14,000'];
/** The row with other cells. */
const row = (more: Record<string, Typed> = {}) => ROW.map((typed, at) => more[HEADER[at]] ?? typed);
const check = (rows: Typed[][], company: Partial<TotalsCompany> = {}, header = HEADER) => checkTotals(sheet(header, ...rows), 'file', { ...COMPANY, ...company });
type Checked = ReturnType<typeof checkTotals>;
const problemsOf = ({ result }: Checked) =>
  result.rows.flatMap(({ row: at, problems }) => problems.map(({ column, code, kind, text }) => `${at} ${column}: ${code}${kind === 'WARNING' ? ' (warning)' : ''}: ${text}`));
const amounts = ({ people }: Checked) =>
  people.map(({ employeeId, totals: of }) => [employeeId, ...(['pay', 'payWithoutBonus', 'incomeTax', 'ptFirstHalf', 'ptSecondHalf', 'lastYearPay'] as const).map((field) => of[field]?.toFixed(2) ?? null)]);
const BAD = 'BAD_AMOUNT: Type an amount such as 145000 or 145000.50.';

describe('a file with opening totals', () => {
  it('says what each person was paid, and what was taken', () => {
    const checked = check([row()]);
    expect(checked.result).toEqual({
      checked: expect.stringMatching(/^[0-9a-f]{64}$/), people: 1, changed: 1, errors: 0, warnings: 0, rows: [{ row: 2, name: 'Asha Rao', employeeCode: 'EMP-00012', problems: [] }],
    });
    expect(amounts(checked)).toEqual([['asha', '162000.00', '150000.00', '0.00', '690.00', '0.00', '114000.00']]);
  });

  it.each<[Typed, string]>([
    ['1,45,000.50', '145000.50'], ['145,000', '145000.00'], ['₹145000', '145000.00'], ['₹ 1,45,000', '145000.00'], [145000.5, '145000.50'], [145000.49999999997, '145000.50'], ['0', '0.00'], ['12', '12.00'], [-0.0000000001, '0.00'], [100.0000009, '100.00'],
  ])('reads %s', (typed, amount) => expect(amounts(check([row({ [LAST]: typed })]))[0].at(-1)).toBe(amount));

  it.each<[string, Typed]>([
    ['three decimals', '12.345'], ['three decimals as a number', 12.345], ['a millionth too much', 100.000001], ['a word', 'none'], ['less than nothing', -1], ['less than nothing as text', '-1'], ['commas in the wrong place', '1,45'], ['commas in the wrong place', '14,5000'],
    ['what Excel took for a date', { kind: 'day', text: '2026-05-01' }], ['more than fits', '1000000000000'], ['"Not taken yet" for pay', 'Not taken yet'],
  ])('refuses %s', (_what, typed) => expect(problemsOf(check([row({ [LAST]: typed })]))).toEqual([`2 ${LAST}: ${BAD}`]));

  it('takes "Not taken yet" for professional tax, however it is typed, and no more than fits', () => {
    expect(amounts(check([row({ [FIRST]: 'not  TAKEN yet' })]))[0][4]).toBe('0.00');
    expect(problemsOf(check([row({ [FIRST]: 'Not yet' }), row({ [NUMBER]: 'EMP-00030', Name: '', [SECOND]: '1000000' })]))).toEqual([`2 ${FIRST}: ${BAD}`, `3 ${SECOND}: ${BAD}`]);
  });

  it('an empty half-year is one that nobody has said, with a warning; not for somebody who is free from the tax', () => {
    const checked = check([row({ [SECOND]: '' }), row({ [NUMBER]: 'EMP-00030', Name: '', [FIRST]: '', [SECOND]: '' })]);
    expect(problemsOf(checked)).toEqual([`2 ${SECOND}: TAX_NOT_SAID (warning): Nobody has said what was taken for October 2026 to March 2027. Type it, or: Not taken yet.`]);
    expect(amounts(checked).map((of) => of.slice(4, 6))).toEqual([['690.00', null], [null, null]]);
  });

  it('nobody but the Owner and HR is warned about a half-year of anybody, or a warning that is not there would say who is free', () => {
    const rows = [row({ [SECOND]: '' }), row({ [NUMBER]: 'EMP-00030', Name: '', [SECOND]: '' })];
    expect(problemsOf(check(rows, { tellsTaxFree: false }))).toEqual([]);
  });

  it('warns of more professional tax than a year has', () => {
    const checked = check([row({ [FIRST]: 1250, [SECOND]: 1310 })]);
    expect(problemsOf(checked)).toEqual([`2 ${SECOND}: TAX_OVER_LIMIT (warning): ₹2,560 together. The most for one tax year is ₹2,500.`]);
    expect(checked.result.errors).toBe(0);
    expect(problemsOf(check([row({ [FIRST]: 1250, [SECOND]: 1250 })]))).toEqual([]);
  });

  it('takes the limit of the first month', () => {
    const law = [{ state: '', key: 'PT_LIMIT', validFrom: parseDay('1900-01-01'), value: { yearly: 2500 } }, { state: '', key: 'PT_LIMIT', validFrom: parseDay('2027-01-02'), value: { yearly: 3000 } }];
    const cells = { [FIRST]: 1250, [SECOND]: 1310 };
    expect(problemsOf(check([row(cells)], { law }))).toEqual([expect.stringContaining('₹2,500')]);
    expect(problemsOf(check([row(cells)], { law: [law[0], { ...law[1], validFrom: JANUARY }] }))).toEqual([]);
  });

  it('last year is asked from whoever joined during it, and not from whoever joined after it', () => {
    const joined = (day: string) => problemsOf(check([row({ [LAST]: '' })], with_({ joiningDate: parseDay(day) }))).length;
    expect([joined('2025-08-01'), joined('2026-03-31'), joined('2026-04-01')]).toEqual([1, 1, 0]);
  });

  it('income tax that is left empty is 0; last year is not known then, with a warning for whoever was here', () => {
    const checked = check([row({ [TAX]: '', [LAST]: '' }), row({ [NUMBER]: 'EMP-00031', Name: '', [LAST]: '' })]);
    expect(problemsOf(checked)).toEqual([`2 ${LAST}: NO_LAST_YEAR (warning): Without last year's pay HR picks the professional tax by hand.`]);
    expect(amounts(checked).map((of) => [of[3], of[6]])).toEqual([['0.00', null], ['0.00', null]]);
  });

  it('no part of the pay is more than the pay', () => {
    const more = 'MORE_THAN_PAY: This cannot be more than the salary.';
    expect(problemsOf(check([row({ [PART]: 170_000 })]))).toEqual([`2 ${PART}: ${more}`]);
    expect(problemsOf(check([row({ [PART]: 162_000, [TAX]: '1,62,000.01' })]))).toEqual([`2 ${TAX}: ${more}`]);
  });

  it('asks for the pay of somebody who has no totals yet', () => {
    const needed = 'NEEDED: Type the salary, or 0.';
    expect(problemsOf(check([row({ [PAY]: '', [PART]: '' })]))).toEqual([`2 ${PAY}: ${needed}`, `2 ${PART}: ${needed}`]);
    expect(amounts(check([row({ [PAY]: 0, [PART]: 0 })]))[0].slice(1, 3)).toEqual(['0.00', '0.00']);
  });

  it.each<[string, Typed, string]>([
    ['nobody', '', 'NEEDED: Type the employee number.'],
    ['a number nobody has', 'EMP-00099', 'NUMBER_UNKNOWN: Nobody here has this number.'],
    ['somebody who joins in the first month', 'EMP-00020', 'NOT_HERE_THEN: Bala Kumar did not work here before 1 January 2027. Delete the row.'],
    ['somebody who left before', 'EMP-00005', 'NOT_HERE_THEN: Joseph Paul does not work here in January 2027. Delete the row.'],
    ['somebody who is not paid here', 'EMP-00006', 'NOT_HERE_THEN: Chitra Devi is not paid through payroll in January 2027. Delete the row.'],
    ['their own record', 'EMP-00001', 'OWN_RECORD: The Owner enters this. Delete the row.'],
    ['somebody whose pay only the Owner sees', 'EMP-00002', 'PAY_HIDDEN: The Owner enters this. Delete the row.'],
  ])('finds %s', (_what, number, problem) => {
    const checked = check([row({ [NUMBER]: number, Name: '' })]);
    expect([problemsOf(checked), checked.people]).toEqual([[`2 ${NUMBER}: ${problem}`], []]);
  });

  it('says of the own record and of hidden pay nothing else', () => {
    const people = [works('hr', 'EMP-00001', 'Meena Iyer', { notPaidFrom: JANUARY }), works('hidden', 'EMP-00002', 'Ravi Shah', { isHidden: true, notPaidFrom: JANUARY })];
    const codes = check([row({ [NUMBER]: 'EMP-00001', Name: '' }), row({ [NUMBER]: 'EMP-00002', Name: '' })], { people }).result.rows.map(({ problems }) => problems.map(({ code }) => code));
    expect(codes).toEqual([['OWN_RECORD'], ['PAY_HIDDEN']]);
  });

  it('finds a person who is there twice, and another name beside the number', () => {
    expect(problemsOf(check([row(), row()]))).toEqual([2, 3].map((at) => `${at} ${NUMBER}: NUMBER_TWICE: This number is in the file twice.`));
    expect(problemsOf(check([row({ Name: 'Usha Rao' })]))).toEqual(['2 Name: OTHER_NAME (warning): EMP-00012 is Asha Rao here.']);
  });

  describe('for somebody who has totals', () => {
    const saved = { firstMonth: JANUARY, ...totals() };

    it('changes only what is in the file', () => {
      const checked = check([['EMP-00012', 1000]], with_({ saved }), [NUMBER, SECOND]);
      expect(problemsOf(checked)).toEqual([]);
      expect(amounts(checked)).toEqual([['asha', '162000.00', '150000.00', '0.00', '690.00', '1000.00', '114000.00']]);
      expect(checked.result.changed).toBe(1);
    });

    it('the same again changes nothing', () => {
      expect(check([row()], with_({ saved })).result).toMatchObject({ people: 1, changed: 0 });
    });

    it('a lower pay is compared with what is there', () => {
      expect(problemsOf(check([['EMP-00012', 140_000]], with_({ saved }), [NUMBER, PAY]))).toEqual([`2 ${PART}: MORE_THAN_PAY: This cannot be more than the salary.`]);
    });

    it('the same amounts for another first month are a change', () => {
      expect(check([row()], with_({ saved: { ...saved, firstMonth: monthStart('2026-12') } })).result).toMatchObject({ people: 1, changed: 1 });
    });

    it('those for another first month count as none', () => {
      const checked = check([['EMP-00012', 0]], with_({ saved: { ...saved, firstMonth: monthStart('2026-12') } }), [NUMBER, SECOND]);
      expect(problemsOf(checked).filter((problem) => !problem.includes('warning'))).toEqual([PAY, PART].map((column) => `2 ${column}: NEEDED: Type the salary, or 0.`));
    });
  });

  it('with an April as the first month only last year is asked, and it can be empty', () => {
    const april = { firstMonth: monthStart('2027-04') };
    const column = 'Salary from April 2026 to March 2027 without bonus and gratuity';
    const checked = check([['EMP-00012', '2,16,000'], ['EMP-00030', '']], april, [NUMBER, column]);
    expect(problemsOf(checked)).toEqual([`3 ${column}: NO_LAST_YEAR (warning): Without last year's pay HR picks the professional tax by hand.`]);
    expect(amounts(checked)).toEqual([['asha', '0.00', '0.00', '0.00', null, null, '216000.00'], ['free', '0.00', '0.00', '0.00', null, null, null]]);
    expect(checked.result.changed).toBe(2);
  });

  it('is another result with another file, month, number here, or anything saved in between', () => {
    const saved = { firstMonth: JANUARY, ...totals() };
    const results = [
      check([row()]), checkTotals(sheet(HEADER, row()), 'another file', COMPANY), check([row()], with_({ saved })), check([row()], with_({ saved: { ...saved, ...totals({ pay: '162001' }) } })),
      check([row()], with_({ id: 'another' })), check([row({ [PAY]: 162_002 })]),
    ];
    expect(new Set(results.map(({ result }) => result.checked)).size).toBe(6);
    expect(check([row()]).result.checked).toBe(results[0].result.checked);
  });

  it('needs the column of the numbers, and knows no others than its own', () => {
    expect(problemsOf(check([['Asha Rao', 1]], {}, ['Name', PAY]))).toEqual([`1 ${NUMBER}: COLUMN_MISSING: This column is needed. Take it from the template.`]);
    expect(problemsOf(check([['EMP-00012', 1]], with_({ saved: { firstMonth: JANUARY, ...totals() } }), [NUMBER, 'Bonus']))[0]).toMatch(/^1 Bonus: UNKNOWN_COLUMN/);
  });
});

it('totals typed for one person follow the same rules', () => {
  expect(wrongTotals(totals(), JANUARY)).toEqual([]);
  expect(wrongTotals(totals({ payWithoutBonus: '162000.01', incomeTax: '170000' }), JANUARY).map(({ field, code }) => [field, code])).toEqual([['payWithoutBonus', 'MORE_THAN_PAY'], ['incomeTax', 'MORE_THAN_PAY']]);
  expect(wrongTotals(totals({ lastYearPay: '-1', ptFirstHalf: '1000000', ptSecondHalf: '0.001' }), JANUARY).map(({ field, code }) => [field, code])).toEqual([['ptFirstHalf', 'BAD_AMOUNT'], ['ptSecondHalf', 'BAD_AMOUNT'], ['lastYearPay', 'BAD_AMOUNT']]);
});

it('totals typed for one person hold nothing that the first month does not ask for', () => {
  const april = monthStart('2027-04');
  const none = { pay: '0', payWithoutBonus: '0', incomeTax: '0', ptFirstHalf: null, ptSecondHalf: null };
  expect(wrongTotals(totals(none), april)).toEqual([]);
  expect(wrongTotals(totals({ ...none, ptFirstHalf: '0' }), april)).toEqual([]);
  expect(wrongTotals(totals({ ...none, pay: '100000' }), april)).toEqual([{ field: 'pay', code: 'NOT_ASKED', text: 'With April 2027 as the first month this is not asked for. Leave it at 0.' }]);
  expect(wrongTotals(totals({ ptSecondHalf: '1' }), monthStart('2027-10')).map(({ field, code }) => [field, code])).toEqual([['ptSecondHalf', 'NOT_ASKED']]);
});

it('totals are asked for from everybody who works here in the first month and did before', () => {
  expect(COMPANY.people.filter((person) => belongsInTotals(person, JANUARY)).map(({ id }) => id)).toEqual(['asha', 'hr', 'hidden', 'free', 'new']);
  expect(belongsInTotals({ ...asha, joiningDate: null }, JANUARY)).toBe(true);
  expect(belongsInTotals({ ...asha, notPaidFrom: monthStart('2027-02') }, JANUARY)).toBe(true);
  // Nobody knows until when they worked.
  expect(belongsInTotals({ ...asha, status: 'EXITED' }, JANUARY)).toBe(false);
});
