import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { type PfCover, pfOf } from './contributions';
import type { PfLine } from './covers';
import { missedPf } from './missed-pf';

const cover = (month: string, kind: PfLine['cover'], on: PfLine['employeeOn'] = 'CEILING'): PfLine => ({ month: monthStart(month), cover: kind, employeeOn: on, employerOn: on, proposed: null });
const NOTHING = { employee: new Prisma.Decimal(0), pension: new Prisma.Decimal(0), employer: new Prisma.Decimal(0), insurance: new Prisma.Decimal(0) };
/** January 2027 as it was finished: with these wages, and PF by this cover. */
const january = (wages: number, taken: PfCover['cover'] = 'OUT') => ({
  month: monthStart('2027-01'), wages: new Prisma.Decimal(wages), pf: pfOf(new Prisma.Decimal(wages), cover('2027-01', taken), PAY_LAW, parseDay('2027-01-31')) ?? NOTHING,
});
type Asked = { since?: string | null; lastDay?: string };
/** What is missing now: employee, pension, the company's PF and insurance. */
const missing = (finished: ReturnType<typeof january>, covers: PfLine[], { since = '2020-04-01', lastDay = '2027-01-31' }: Asked = {}) => {
  const pf = missedPf(finished, covers, since === null ? null : parseDay(since), parseDay(lastDay), PAY_LAW);
  return pf && [pf.employee, pf.pension, pf.employer, pf.insurance].map(Number);
};
const IN = cover('2027-01', 'PF_AND_PENSION');

it('is all of it when the month was finished without PF', () => expect(missing(january(18_000), [IN])).toEqual([2_160, 1_499, 661, 90]));

it('is nothing once it was taken', () => {
  const { month, wages, pf } = january(18_000, 'PF_AND_PENSION');
  expect(missing({ month, wages, pf }, [IN])).toBeNull();
  expect(missing({ month, wages, pf: { ...pf, employee: new Prisma.Decimal(2_000) } }, [IN])).toEqual([160, 0, 0, 0]);
});

it('is nothing for somebody who is not in PF in that month', () => {
  expect(missing(january(18_000), [cover('2027-01', 'OUT')])).toBeNull();
  expect(missing(january(18_000), [cover('2027-01', 'OUT'), cover('2027-02', 'PF_AND_PENSION')])).toBeNull();
  expect(missing(january(18_000), [])).toBeNull();
});

it('is not a pension that was decided later', () => expect(missing(january(18_000, 'PF_ONLY'), [IN])).toBeNull());

it('is nothing before the company was registered, although the first decision holds for the months before it', () => {
  const inMarch = [cover('2027-03', 'PF_AND_PENSION')];
  expect(missing(january(18_000), inMarch, { since: '2027-03-01' })).toBeNull();
  expect(missing(january(18_000), inMarch, { since: null })).toBeNull();
  expect(missing(january(18_000), inMarch, { since: '2027-01-01' })).toEqual([2_160, 1_499, 661, 90]);
});

it('counts a registration in the month up to the last day of the person', () => {
  const since = '2027-01-20';
  expect(missing(january(18_000), [IN], { since, lastDay: '2027-01-15' })).toBeNull();
  expect(missing(january(18_000), [IN], { since, lastDay: '2027-01-20' })).not.toBeNull();
});

it('is never what is above the ceiling', () => {
  const fullPay = cover('2027-01', 'PF_AND_PENSION', 'FULL_PAY');
  expect(missing(january(40_000, 'PF_AND_PENSION'), [fullPay])).toBeNull();
  expect(missing(january(40_000), [fullPay])).toEqual([3_000, 2_083, 917, 125]);
});

it('is by the rates of the last day of that month', () => {
  const law = [...PAY_LAW, { state: '', key: 'PF_RATE', validFrom: parseDay('2027-01-31'), value: { employee: 10, employer: 10 } }];
  expect(missedPf(january(18_000), [IN], parseDay('2020-04-01'), parseDay('2027-01-15'), law)?.employee.toNumber()).toBe(1_800);
});
