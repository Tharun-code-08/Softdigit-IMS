import type { HttpException } from '@nestjs/common';
import { PAY_LAW } from './law-rows.testing';
import { RULE_FORMS } from './rule-values';

/** A company in India without a time zone of its own. */
const AT = { prisma: { tenantRegionalSettings: { findUnique: async () => null }, hrLawValue: { findMany: async () => PAY_LAW } } as never, companyId: 'c1', from: new Date('2027-01-01') };
/** The value that is kept, or the status, the field and the sentence of the refusal. */
const check = async (key: 'LEAVE_YEAR_START' | 'LEAVE_FROM' | 'CLOSE_FROM' | 'UNANSWERED' | 'PERMISSION_LIMITS' | 'DAYS_FROM' | 'ONE_DAY_PAY' | 'CUT_LATE' | 'PAY_DAY' | 'PAYROLL_APPROVAL', value: unknown) => {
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

  it('the first month that is closed is chosen from the same months', async () => {
    jest.setSystemTime(new Date('2026-12-24T04:30:00Z'));
    expect(await check('CLOSE_FROM', '2026-11-01')).toBe('2026-11-01');
    for (const value of ['2026-10-01', '2026-12-02', null]) expect(await check('CLOSE_FROM', value)).toBe('400 value: Choose the first day of a month, from 1 November 2026 to 1 December 2027.');
  });

  it('reads as a day, or as not set', () => {
    expect([RULE_FORMS.LEAVE_FROM.text('2027-01-01', new Map()), RULE_FORMS.LEAVE_FROM.text(null, new Map())]).toEqual(['1 January 2027', 'Not set']);
  });
});

describe('what happens when nobody answers', () => {
  it('is three numbers of days, each larger than the one before, up to 30', async () => {
    for (const days of [{ remind: 1, toHr: 2, tellOwner: 4 }, { remind: 5, toHr: 29, tellOwner: 30 }]) expect(await check('UNANSWERED', days)).toEqual(days);
    const wrong = [undefined, null, 3, '1, 2, 4', [1, 2, 4], { remind: 1, toHr: 2 }, { remind: 0, toHr: 2, tellOwner: 4 }, { remind: 2, toHr: 2, tellOwner: 4 }, { remind: 1, toHr: 5, tellOwner: 4 }, { remind: 1, toHr: 2, tellOwner: 31 }, { remind: 1.5, toHr: 2, tellOwner: 4 }, { remind: '1', toHr: 2, tellOwner: 4 }, { remind: 1, toHr: 2, tellOwner: 4, more: 5 }];
    for (const value of wrong) expect(await check('UNANSWERED', value)).toBe('400 value: Enter whole days from 1 to 30, each number larger than the one before.');
  });

  it('reads as a sentence, and as three numbers in the history', () => {
    const days = { remind: 1, toHr: 2, tellOwner: 4 };
    expect(RULE_FORMS.UNANSWERED.text(days, new Map())).toBe('Reminder after 1 day, to HR after 2 days, the Owner is told after 4 days');
    expect(RULE_FORMS.UNANSWERED.kept!(days)).toBe('1, 2, 4');
  });
});

describe('the limits of permission', () => {
  it('are 15 to 240 minutes and 1 to 31 a month', async () => {
    for (const limits of [{ longestMinutes: 120, perMonth: 2 }, { longestMinutes: 15, perMonth: 1 }, { longestMinutes: 240, perMonth: 31 }]) expect(await check('PERMISSION_LIMITS', limits)).toEqual(limits);
    const wrong = [undefined, null, 120, {}, { longestMinutes: 120 }, { longestMinutes: 14, perMonth: 2 }, { longestMinutes: 241, perMonth: 2 }, { longestMinutes: 120, perMonth: 0 }, { longestMinutes: 120, perMonth: 32 }, { longestMinutes: 90.5, perMonth: 2 }, { longestMinutes: 120, perMonth: 2, more: 1 }];
    for (const value of wrong) expect(await check('PERMISSION_LIMITS', value)).toBe('400 value: Enter 15 to 240 minutes, and 1 to 31 a month.');
  });

  it('read as a sentence, and as two numbers in the history', () => {
    expect(RULE_FORMS.PERMISSION_LIMITS.text({ longestMinutes: 120, perMonth: 2 }, new Map())).toBe('At most 120 minutes each, 2 a month');
    expect(RULE_FORMS.PERMISSION_LIMITS.kept!({ longestMinutes: 120, perMonth: 2 })).toBe('120, 2');
  });
});

describe('the day on which the pay is due', () => {
  it('is a whole day up to the one that the law allows', async () => {
    for (const day of [1, 3, 5]) expect(await check('PAY_DAY', day)).toBe(day);
    for (const value of [0, 6, 4.5, -1, '5', null, undefined, true]) {
      expect(await check('PAY_DAY', value)).toBe('400 value: Choose a day from 1 to 5. In Tamil Nadu the salary is due on the 5th at the latest.');
    }
  });

  it('reads as a day of the next month', () => {
    expect([1, 2, 3, 4, 5].map((day) => RULE_FORMS.PAY_DAY.text(day, new Map()))).toEqual(['1st', '2nd', '3rd', '4th', '5th'].map((day) => `The ${day} of the month after`));
  });
});

describe('how the days of a month are paid', () => {
  it('is one of the choices', async () => {
    expect([await check('DAYS_FROM', 'TYPED'), await check('DAYS_FROM', 'ATTENDANCE'), await check('ONE_DAY_PAY', 'WORKING_DAYS'), await check('CUT_LATE', true)]).toEqual(['TYPED', 'ATTENDANCE', 'WORKING_DAYS', true]);
    expect([await check('DAYS_FROM', 'typed'), await check('ONE_DAY_PAY', 30), await check('CUT_LATE', 'true')]).toEqual(['400 value: Choose TYPED or ATTENDANCE.', '400 value: Choose MONTH_DAYS or WORKING_DAYS.', '400 value: Say true or false.']);
  });

  it('needs month close only for attendance', () => {
    expect([RULE_FORMS.DAYS_FROM.needs!('TYPED'), RULE_FORMS.DAYS_FROM.needs!('ATTENDANCE')]).toEqual([null, 'hr-month-close']);
  });

  it('needs closed months and a later pay day for attendance, from whichever side it is changed', async () => {
    const line = (key: string, value: unknown, from: string) => ({ key, value, validFrom: new Date(`${from}T00:00:00Z`) });
    const answer = async (...lines: ReturnType<typeof line>[]) => {
      const tx = { hrCompanyRule: { findMany: async () => lines } } as never;
      const error = await RULE_FORMS.PAY_DAY.assertMayChange!(tx, 'c1', new Date('2026-12-26')).then(() => null, (one: HttpException) => one);
      return error && (error.getResponse() as { message: string }).message;
    };
    const attendance = line('DAYS_FROM', 'ATTENDANCE', '2027-01-01');
    expect(await answer(line('DAYS_FROM', 'TYPED', '2027-01-01'), line('PAY_DAY', 1, '2027-01-01'))).toBeNull();
    expect(await answer(attendance)).toMatch(/^Days come from attendance from 1 January 2027 on\. Months have to be closed/);
    expect(await answer(attendance, line('CLOSE_FROM', '2027-02-01', '2026-12-20'))).toMatch(/^Days come from attendance/);
    const closes = line('CLOSE_FROM', '2027-01-01', '2026-12-20');
    expect(await answer(attendance, closes)).toBeNull();
    expect(await answer(attendance, closes, line('PAY_DAY', 3, '2027-03-01'))).toMatch(/due on the 4th at the earliest\.$/);
    expect(await answer(attendance, closes, line('PAY_DAY', 4, '2027-03-01'))).toBeNull();
  });
});

describe('who approves payroll, and confirms changes of pay and accounts', () => {
  it('is one of three choices', async () => {
    for (const value of ['OWNER', 'HR', 'OWNER_ALL']) expect(await check('PAYROLL_APPROVAL', value)).toBe(value);
    for (const value of ['hr', 'owner', '', null, undefined, true]) expect(await check('PAYROLL_APPROVAL', value)).toBe('400 value: Choose OWNER, HR or OWNER_ALL.');
  });

  it('reads as who says yes to a run, and what happens with a change', () => {
    expect((['OWNER', 'HR', 'OWNER_ALL'] as const).map((value) => RULE_FORMS.PAYROLL_APPROVAL.text(value, new Map()))).toEqual([
      'The Owner. Changes of pay and accounts count at once, and the Owner is told', 'The Owner or HR. Changes of pay and accounts count at once, and the Owner is told',
      'The Owner. Changes of pay and accounts wait until the Owner says yes',
    ]);
  });
});
