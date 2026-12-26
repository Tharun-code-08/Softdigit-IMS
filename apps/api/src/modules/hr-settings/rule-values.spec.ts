import type { HttpException } from '@nestjs/common';
import { RULE_FORMS } from './rule-values';

/** A company in India without a time zone of its own. */
const AT = { prisma: { tenantRegionalSettings: { findUnique: async () => null } } as never, companyId: 'c1' };
/** The value that is kept, or the status, the field and the sentence of the refusal. */
const check = async (key: 'LEAVE_YEAR_START' | 'LEAVE_FROM' | 'PAYROLL_APPROVAL', value: unknown) => {
  try {
    return await RULE_FORMS[key].check(value, AT);
  } catch (error) {
    const { message, details } = (error as HttpException).getResponse() as { message: string; details: { field: string } };
    return `${(error as HttpException).getStatus()} ${details.field}: ${message}`;
  }
};

describe('the start of the leave year', () => {
  it('is a month', async () => {
    for (const month of [1, 4, 12]) expect(await check('LEAVE_YEAR_START', month)).toBe(month);
    for (const value of [undefined, null, 0, 13, 4.5, '4', true]) expect(await check('LEAVE_YEAR_START', value)).toBe('400 value: Choose a month.');
  });

  it('reads as the first day of the month', () => {
    expect([1, 4, 12].map((month) => RULE_FORMS.LEAVE_YEAR_START.text(month, new Map()))).toEqual(['1 January', '1 April', '1 December']);
  });
});

describe('the first day of leave', () => {
  // Already the 25th in India.
  beforeAll(() => { jest.useFakeTimers({ now: new Date('2026-12-24T19:00:00Z') }); });
  afterAll(() => { jest.useRealTimers(); });

  it('is the first of a month, from last month to one year ahead', async () => {
    for (const day of ['2026-11-01', '2027-01-01', '2027-12-01']) expect(await check('LEAVE_FROM', day)).toBe(day);
    for (const value of ['2026-10-01', '2028-01-01', '2027-01-02', '2027-13-01', '2027-1-01', 20270101, null, undefined]) {
      expect(await check('LEAVE_FROM', value)).toBe('400 value: Choose the first day of a month, from 1 November 2026 to 1 December 2027.');
    }
  });

  it('counts the months from today in India', async () => {
    jest.setSystemTime(new Date('2026-12-31T18:30:00Z'));
    expect(await check('LEAVE_FROM', '2028-01-01')).toBe('2028-01-01');
    expect(await check('LEAVE_FROM', '2026-11-01')).toBe('400 value: Choose the first day of a month, from 1 December 2026 to 1 January 2028.');
  });

  it('reads as a day, or as not set', () => {
    expect([RULE_FORMS.LEAVE_FROM.text('2027-01-01', new Map()), RULE_FORMS.LEAVE_FROM.text(null, new Map())]).toEqual(['1 January 2027', 'Not set']);
  });
});

describe('who confirms changes of pay and accounts', () => {
  it('is one of two choices', async () => {
    for (const value of ['OWNER', 'OWNER_ALL']) expect(await check('PAYROLL_APPROVAL', value)).toBe(value);
    for (const value of ['HR', 'owner', '', null, undefined, true]) expect(await check('PAYROLL_APPROVAL', value)).toBe('400 value: Choose OWNER or OWNER_ALL.');
  });

  it('reads as what happens with a change', () => {
    expect((['OWNER', 'OWNER_ALL'] as const).map((value) => RULE_FORMS.PAYROLL_APPROVAL.text(value, new Map()))).toEqual([
      'Changes of pay and accounts count at once, and the Owner is told', 'Changes of pay and accounts wait until the Owner says yes',
    ]);
  });
});
