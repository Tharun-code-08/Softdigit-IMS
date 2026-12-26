import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { payMonth } from '../month-pay';
import { formatDay, parseDay } from '../pay-lines';
import { dueByLaw, esiDue, missedPfPart, openDay, openForFile, pfByPerson, pfDue, pfPart, type PfPart, stateOf, toFiled, totalOf } from './due-amounts';

const decimal = (amount: number | string) => new Prisma.Decimal(amount);
const JANUARY = payMonth(2027, 1);
const numbers = (amounts: Record<string, Prisma.Decimal>) => Object.fromEntries(Object.entries(amounts).map(([key, amount]) => [key, amount.toNumber()]));

/** 18,000 a month, in PF and pension. */
const ROW = {
  pfEmployeeOn: 'CEILING', pfEmployerOn: 'CEILING', pfWages: decimal(18_000), pensionWages: decimal(18_000), insuranceWages: decimal(18_000),
  pfEmployee: decimal(2_160), pension: decimal(1_499), pfEmployer: decimal(661), insurance: decimal(90),
} as const;
const part = (employeeId: string, more: object = {}, isOwners = false) => pfPart({ ...ROW, ...more }, { employeeId, isOwners })!;

describe('what is due for PF', () => {
  it('is every share, the insurance and the admin charge on all wages together', () => {
    const lines = pfDue([part('asha'), part('bala')], PAY_LAW, JANUARY);
    // 0.5% of 36,000 is 180, and the charge is at least 500.
    expect(lines.map(({ name, amount }) => [name, amount.toNumber()])).toEqual([
      ["Employees' share", 4_320], ['Provident fund, paid by the company', 1_322], ['Pension', 2_998], ['Insurance', 180], ['Admin charge', 500],
    ]);
    expect(totalOf(lines).toNumber()).toBe(9_320);
  });

  it('is the least charge in a month without anybody in it', () => expect(totalOf(pfDue([], PAY_LAW, JANUARY)).toNumber()).toBe(75));

  it('has the wages of the company in the file when only the employee pays on more', () => {
    const { pf, chargedOn } = part('asha', { pfEmployeeOn: 'FULL_PAY', pfWages: decimal(40_000), insuranceWages: decimal(25_000), pensionWages: decimal(25_000) });
    expect([pf.pfWages.toNumber(), chargedOn.toNumber()]).toEqual([25_000, 40_000]);
    const both = part('asha', { pfEmployeeOn: 'FULL_PAY', pfEmployerOn: 'FULL_PAY', pfWages: decimal(40_000), insuranceWages: decimal(25_000) });
    expect(both.pf.pfWages.toNumber()).toBe(40_000);
  });

  it('leaves out who is not in PF', () => expect(pfPart({ ...ROW, pfWages: null }, { employeeId: 'asha', isOwners: false })).toBeNull());

  it('takes PF that was missed into its own month', () => {
    const missed = (more: object) => missedPfPart({ of: 'PF_MISSED', month: '2026-11', wages: '40000.00', employee: '3000.00', pension: '2083.00', employer: '917.00', insurance: '125.00', paidBy: 'COMPANY', consent: null, ...more }, { employeeId: 'asha', isOwners: false }, PAY_LAW);
    expect(numbers(missed({}).pf)).toEqual({ pfWages: 25_000, pensionWages: 25_000, insuranceWages: 25_000, employeeShare: 3_000, pensionPart: 2_083, employerShare: 917 });
    // The company pays on all of it, and the person is in no pension.
    expect(numbers(missed({ employee: '4800.00', employer: '4800.00', pension: '0.00' }).pf)).toMatchObject({ pfWages: 40_000, pensionWages: 0, insuranceWages: 25_000 });
  });

  it('adds up what several payslips hold of one month', () => {
    const people = pfByPerson([part('asha'), part('bala'), part('asha', { pfWages: decimal(1_000), pfEmployee: decimal(120) })]);
    expect([people.size, people.get('asha')!.pf.pfWages.toNumber(), people.get('asha')!.pf.employeeShare.toNumber()]).toEqual([2, 19_000, 2_280]);
  });

  it('counts the wages of a month once when PF that was missed was taken in two steps', () => {
    const missed = (wages: number, [employee, pension, employer, insurance]: number[]) =>
      missedPfPart({ of: 'PF_MISSED', month: '2026-11', wages: `${wages}`, employee: `${employee}`, pension: `${pension}`, employer: `${employer}`, insurance: `${insurance}`, paidBy: 'COMPANY', consent: null }, { employeeId: 'asha', isOwners: false }, PAY_LAW);
    // PF on 18,000 first. After a raise the month has 20,000, and 240 of 2,400 are missing.
    const steps = [missed(18_000, [2_160, 1_499, 661, 90]), missed(20_000, [240, 167, 73, 10])];
    const whole = { pfWages: 20_000, pensionWages: 20_000, insuranceWages: 20_000, employeeShare: 2_400, pensionPart: 1_666, employerShare: 734 };
    for (const parts of [steps, [...steps].reverse()]) expect(numbers(pfByPerson(parts).get('asha')!.pf)).toEqual(whole);
    // Once the first step is filed, 2,000 of wages are left for the 240.
    const { arrears } = openForFile(pfByPerson(steps).values(), [toFiled('asha', steps[0].pf)]);
    expect(arrears.map(({ pf }) => numbers(pf))).toEqual([{ pfWages: 2_000, pensionWages: 2_000, insuranceWages: 2_000, employeeShare: 240, pensionPart: 167, employerShare: 73 }]);
    // 0.5% of 20,000 and 120,000 is 700.
    expect(pfDue([...steps, part('bala', { pfWages: decimal(120_000) })], PAY_LAW, JANUARY).at(-1)!.amount.toNumber()).toBe(700);
    // A payslip that took PF on 2,000 of the 20,000 itself.
    const some = part('asha', { pfWages: decimal(2_000), pensionWages: decimal(2_000), insuranceWages: decimal(2_000), pfEmployee: decimal(240), pension: decimal(167), pfEmployer: decimal(73) });
    expect(numbers(pfByPerson([missed(20_000, [2_160, 1_499, 661, 90]), some]).get('asha')!.pf)).toEqual(whole);
  });
});

it('what is due for ESI is both shares', () => {
  const people = [{ employeeId: 'asha', isOwners: false, employee: decimal(135), employer: decimal(585) }, { employeeId: 'bala', isOwners: false, employee: decimal(0), employer: decimal(98) }];
  expect(totalOf(esiDue(people)).toNumber()).toBe(818);
});

describe('the last day', () => {
  it('is the 15th of the month after', () => {
    expect(formatDay(dueByLaw('PF', JANUARY, PAY_LAW)!)).toBe('2027-02-15');
    expect(formatDay(dueByLaw('ESI', payMonth(2026, 12), PAY_LAW)!)).toBe('2027-01-15');
  });
  it('is not known for a month before the rule', () => expect(dueByLaw('ESI', payMonth(2026, 10), PAY_LAW)).toBeNull());
});

describe('who goes into which file', () => {
  const open = (people: PfPart[], filed: Parameters<typeof openForFile>[1]) => {
    const { month, arrears } = openForFile(people, filed);
    return { month: month.map(({ employeeId }) => employeeId), arrears: arrears.map(({ employeeId, pf }) => [employeeId, pf.pfWages.toNumber(), pf.employeeShare.toNumber()]) };
  };
  const asha = part('asha');

  it('everybody into that of the month, while no return is approved', () => expect(open([asha, part('bala')], [])).toEqual({ month: ['asha', 'bala'], arrears: [] }));

  it('later people into a second one of the month, and nobody twice', () => {
    expect(open([asha, part('bala')], [toFiled('asha', asha.pf)])).toEqual({ month: ['bala'], arrears: [] });
  });

  it('what came on top for somebody who was filed into that of arrears', () => {
    const now = part('asha', { pfWages: decimal(19_000), pensionWages: decimal(19_000), insuranceWages: decimal(19_000), pfEmployee: decimal(2_280), pension: decimal(1_583), pfEmployer: decimal(697) });
    const first = toFiled('asha', asha.pf);
    expect(open([now], [first])).toEqual({ month: [], arrears: [['asha', 1_000, 120]] });
    // That was filed too.
    const { arrears } = openForFile([now], [first]);
    expect(open([now], [first, toFiled('asha', arrears[0].pf)])).toEqual({ month: [], arrears: [] });
  });

  it('nothing for an amount that is lower now: a return takes nothing back', () => {
    expect(open([part('asha', { pfWages: decimal(17_000), pfEmployee: decimal(2_040), pension: decimal(1_416), pfEmployer: decimal(624), pensionWages: decimal(17_000), insuranceWages: decimal(17_000) })], [toFiled('asha', asha.pf)])).toEqual({ month: [], arrears: [] });
  });
});

describe('how a due stands', () => {
  const state = (paid: number, today: string, dueOn: string | null = '2027-02-15') => stateOf([{ amount: decimal(100), day: dueOn ? parseDay(dueOn) : null }], decimal(paid), parseDay(today));
  it('is open, partly paid, paid, or late from the day after', () => {
    expect([state(0, '2027-02-15'), state(40, '2027-02-15'), state(100, '2027-03-01'), state(40, '2027-02-16'), state(0, '2027-05-01', null)]).toEqual(['OPEN', 'PART', 'PAID', 'LATE', 'OPEN']);
  });

  // 300 of a village by 15 February, and 1,250 of a town by 31 March.
  const places = [{ amount: decimal(1_250), day: parseDay('2027-03-31') }, { amount: decimal(300), day: parseDay('2027-02-15') }];
  const at = (paid: number, today: string) => [stateOf(places, decimal(paid), parseDay(today)), formatDay(openDay(places, decimal(paid))!)];

  it('is late only by what had to be paid until then, and the day is the first one that is open', () => {
    expect([at(0, '2027-02-15'), at(0, '2027-02-16'), at(299, '2027-02-16')]).toEqual([['OPEN', '2027-02-15'], ['LATE', '2027-02-15'], ['LATE', '2027-02-15']]);
    expect([at(300, '2027-02-16'), at(300, '2027-03-31'), at(300, '2027-04-01')]).toEqual([['PART', '2027-03-31'], ['PART', '2027-03-31'], ['LATE', '2027-03-31']]);
    expect(at(1_550, '2027-04-01')).toEqual(['PAID', '2027-03-31']);
  });

  it('has no day where nobody knows it', () => {
    expect([openDay([{ amount: decimal(100), day: null }], decimal(0)), openDay([], decimal(0))]).toEqual([null, null]);
  });
});
