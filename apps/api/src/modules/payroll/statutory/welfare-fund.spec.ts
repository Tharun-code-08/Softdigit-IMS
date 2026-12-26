import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import type { Employment } from '../../hr-setup/roster-day';
import { december, jobFrom, november } from '../month/month.testing';
import { formatDay, parseDay } from '../pay-lines';
import { mostPeople, twelveMonthsTo, welfareFund } from './welfare-fund';

type Person = Parameters<typeof welfareFund>[0];
const works = (joins: string | null, leaves: string | null = null): Employment => ({ joiningDate: joins ? parseDay(joins) : null, exitDate: leaves ? parseDay(leaves) : null, status: 'ACTIVE', isActive: true });
const worker = (more: Partial<Person> = {}): Person => ({ ...works('2024-03-04'), isInTamilNadu: true, job: jobFrom(null, 'WORKER'), monthWages: new Prisma.Decimal(18_000), gross: new Prisma.Decimal(18_000), ...more });
/** "20 + 40", or null. */
const shares = (more: Partial<Person> = {}, people = 5, month = december) => { const fund = welfareFund(worker(more), people, PAY_LAW, month); return fund && `${fund.employee} + ${fund.employer}`; };
const supervisor = (wages: number | string) => ({ job: jobFrom(null, 'SUPERVISOR'), monthWages: new Prisma.Decimal(wages) });

it.each<[string, Partial<Person>, string | null]>([
  ['a worker', {}, '20 + 40'], ['somebody of whom nobody has said the group', { job: jobFrom(null, null) }, '20 + 40'], ['somebody without a line of the job', { job: undefined }, '20 + 40'],
  ['a manager', { job: jobFrom(null, 'MANAGER') }, null], ['somebody part-time', { job: jobFrom(null, 'WORKER', { employmentType: 'PART_TIME' }) }, null], ['an apprentice', { job: jobFrom(null, 'WORKER', { apprentice: true }) }, null],
  ['a supervisor at the limit', supervisor(15_000), '20 + 40'], ['a supervisor above it', supervisor('15000.01'), null],
  ['somebody with 30 days', works('2026-12-02'), '20 + 40'], ['somebody with 29', works('2026-12-03'), null], ['somebody without a joining day', works(null), '20 + 40'],
  ['somebody who left the day before the last', works('2024-03-04', '2026-12-30'), null], ['somebody who leaves on it', works('2024-03-04', '2026-12-31'), '20 + 40'],
  ['somebody without pay', { gross: new Prisma.Decimal(0) }, '0 + 40'], ['somebody in another state', { isInTamilNadu: false }, null],
])('in December %s pays: %#', (_who, more, expected) => expect(shares(more)).toBe(expected));

it('nobody pays in another month, or in a company with fewer people', () => {
  expect([shares({}, 5, november), shares({}, 4)]).toEqual([null, null]);
});

it('the people are those of the day with the most of them, in 12 months', () => {
  const from = twelveMonthsTo(december);
  expect(formatDay(from)).toBe('2026-01-01');
  const four = Array.from({ length: 4 }, () => works('2024-01-01'));
  const count = (...others: Employment[]) => mostPeople([...four, ...others], from, december.end);
  expect([count(), count(works('2026-03-01', '2026-03-31')), count(works('2025-03-01', '2025-12-31'))]).toEqual([4, 5, 4]);
  // One leaves before the other one comes.
  expect(count(works('2026-03-01', '2026-03-31'), works('2026-04-01', '2026-04-30'))).toBe(5);
  expect(count(works('2026-03-01', '2026-04-01'), works('2026-04-01', '2026-04-30'))).toBe(6);
  expect(mostPeople([], from, december.end)).toBe(0);
});
