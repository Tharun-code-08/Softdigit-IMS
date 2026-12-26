import { Prisma } from '@prisma/client';
import { parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { amountOf, numberOf } from './month.testing';
import { inputMonth, numbersFor, type NumberKind, typedDays, type Works, wrongNumber } from './typed-inputs';

const works = (more: Partial<Works> = {}): Works => ({ name: 'Asha Rao', month: monthStart('2026-11'), days: 13, perMonth: true, perHour: false, noExtras: false, ...more });
const HOURLY = { perMonth: false, perHour: true };

describe('which numbers count for a person', () => {
  it.each([
    ['per month', {}, ['UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED']],
    ['per hour', HOURLY, ['HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS']],
    ['both', { perHour: true }, ['UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS']],
    ['a manager per month', { noExtras: true }, ['UNPAID_DAYS']],
    ['a manager per hour', { ...HOURLY, noExtras: true }, ['HOURS']],
    ['a manager with both', { perHour: true, noExtras: true }, ['UNPAID_DAYS', 'HOURS']],
  ] as [string, Partial<Works>, NumberKind[]][])('%s', (_who, more, takes) => expect(numbersFor(works(more))).toEqual(takes));
});

describe('a number that cannot be', () => {
  const wrong = (kind: NumberKind, number: number, more: Partial<Works> = {}) => wrongNumber(kind, new Prisma.Decimal(number), works(more));
  const HERE = 'Asha Rao works here on 13 days of November 2026.';

  it('is more or less than the days or hours somebody works here', () => {
    const halves = { field: 'number', text: `Type 0.5 to 13 days, whole or half. ${HERE}` };
    for (const days of [-0.5, 0.25, 13.5, 14]) expect(wrong('UNPAID_DAYS', days)).toEqual({ field: 'number', text: `Type 0 to 13 days, whole or half. ${HERE}` });
    for (const days of [0, 0.25, 14]) expect(wrong('FREE_DAYS', days, HOURLY)).toEqual(halves);
    for (const days of [0, 1.5, 14]) expect(wrong('HOLIDAYS_WORKED', days)).toEqual({ field: 'number', text: `Type 1 to 13 whole days. ${HERE}` });
    for (const hours of [-1, 312.01]) expect(wrong('HOURS', hours)).toEqual({ field: 'number', text: `Type 0 to 312 hours. ${HERE}` });
    for (const hours of [0, 312.01]) expect(wrong('EXTRA_HOURS', hours)).toEqual({ field: 'number', text: `Type 0.01 to 312 hours. ${HERE}` });
    expect(wrong('UNPAID_DAYS', 2, { days: 1 })?.text).toBe('Type 0 to 1 day, whole or half. Asha Rao works here on 1 day of November 2026.');
  });

  it('is not one at the limits', () => {
    const fine: [NumberKind, number][] = [['UNPAID_DAYS', 0], ['UNPAID_DAYS', 0.5], ['UNPAID_DAYS', 13], ['HOURS', 0], ['HOURS', 312], ['EXTRA_HOURS', 0.01], ['EXTRA_HOURS', 312], ['HOLIDAYS_WORKED', 1], ['HOLIDAYS_WORKED', 13]];
    for (const [kind, number] of fine) expect([kind, number, wrong(kind, number)]).toEqual([kind, number, null]);
    expect(wrong('FREE_DAYS', 0.5, HOURLY)).toBeNull();
  });

  it('is one of a kind that does not count for the person', () => {
    const forManagers = 'This does not count for Asha Rao: managers and people whose work is travelling get no extra time, no double pay for a holiday and no free days.';
    expect(wrong('UNPAID_DAYS', 1, HOURLY)).toEqual({ field: 'kind', text: 'This does not count for Asha Rao, who is paid per hour.' });
    expect(wrong('FREE_DAYS', 1)).toEqual({ field: 'kind', text: 'This does not count for Asha Rao, who is paid per month.' });
    for (const kind of ['HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED'] as const) expect(wrong(kind, 1, { noExtras: true })).toEqual({ field: 'kind', text: forManagers });
    expect(wrong('FREE_DAYS', 1, { ...HOURLY, noExtras: true })).toEqual({ field: 'kind', text: forManagers });
  });
});

it('nothing typed is 0, but for the hours', () => {
  const read = (inputs: Parameters<typeof typedDays>[0]) => Object.values(typedDays(inputs)).map((value) => value && String(value));
  expect(read([])).toEqual(['TYPED', '0', null, '0', '0', '0']);
  const typed = [numberOf('UNPAID_DAYS', 1.5), numberOf('HOURS', 0), numberOf('EXTRA_HOURS', '2.25'), numberOf('HOLIDAYS_WORKED', 1), numberOf('FREE_DAYS', 4), amountOf('EARNING', 500, 'bonus')];
  expect(read(typed)).toEqual(['TYPED', '1.5', '0', '2.25', '1', '4']);
});

describe('the month of an input', () => {
  const asked = (month: string, firstMonth: string | null = '2027-01') => {
    try {
      return inputMonth(month, firstMonth === null ? null : monthStart(firstMonth), parseDay('2026-12-25'));
    } catch (error) {
      return (error as { getResponse(): object }).getResponse();
    }
  };

  it('is from the first month of the new payroll to 12 months ahead', () => {
    const outside = { message: 'Choose a month from January 2027 to December 2027.', details: { field: 'month' } };
    for (const month of ['2026-12', '2028-01', '2027', '2027-13']) expect(asked(month)).toEqual(outside);
    for (const month of ['2027-01', '2027-12']) expect(asked(month)).toEqual(monthStart(month));
  });

  it('is none without a start', () => expect(asked('2027-01', null)).toMatchObject({ code: 'NOT_STARTED' }));
});
