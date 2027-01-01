import { withBodies } from '@/lib/hr/company-settings';
import type { SettingForm } from '@/lib/hr/setting-forms';
import { DAYS_CHOICES, ONE_DAY_CHOICES, type HrSettingKey } from '@/lib/hr/settings-text';
import type { HrSetting } from '@/lib/hr/settings-types';

/** The settings of payroll on Pay setup: lines for the tables of lib/hr/setting-forms. The website's features/hr/settings and payroll/setup/PaySetupPage. */

type PaySettingKey = 'DAYS_FROM' | 'ONE_DAY_PAY' | 'CUT_LATE' | 'PAY_DAY' | 'PAYROLL_APPROVAL';
export const PAY_ABOUT = {
  DAYS_FROM: { about: 'Where the new payroll gets the unpaid days and hours of each person from.', button: 'Choose where they come from' },
  ONE_DAY_PAY: { about: 'What an unpaid day costs somebody who is paid per month. Used only when the days come from attendance.', button: 'Change how it is worked out' },
  CUT_LATE: { about: 'Whether somebody is paid for minutes in which they came late or left early. Used only when the days come from attendance.', button: 'Change whether they are paid' },
  PAY_DAY: { about: 'The day of the month after on which salaries are due. A Sunday or a holiday of the default shop: the working day before.', button: 'Change the day' },
  PAYROLL_APPROVAL: { about: 'Who says yes to a payroll run, and what happens when somebody other than the Owner changes the pay, the bank account or the UPI ID of a person.', button: 'Choose who approves' },
} as const satisfies Record<PaySettingKey, { about: string; button: string }>;

/** Those that Pay setup shows. Days that HR types make no use of two of them. */
export function paySettingKeys(settings: readonly Pick<HrSetting, 'key' | 'now' | 'coming'>[]): HrSettingKey[] {
  const days = settings.find(({ key }) => key === 'DAYS_FROM');
  const hasAttendance = days !== undefined && [days.now, ...days.coming].some(({ value }) => value === 'ATTENDANCE');
  return ['PAY_DAY', 'DAYS_FROM', ...(hasAttendance ? (['ONE_DAY_PAY', 'CUT_LATE'] as const) : []), 'PAYROLL_APPROVAL'];
}

/** The server has the last day that the law allows. */
const PAY_DAYS = ['1st', '2nd', '3rd', '4th', '5th'].map((day, at) => ({ value: String(at + 1), title: `The ${day}`, body: '' }));
/** Whoever changes one of two mostly wants the other one. */
const otherThan = (one: string, other: string) => (now: unknown) => (String(now) === one ? other : one);

export const PAY_FORMS = {
  DAYS_FROM: {
    kind: 'MONTH', label: 'Where the days come from', startsWith: otherThan('TYPED', 'ATTENDANCE'), valueOf: String,
    choices: withBodies(DAYS_CHOICES, { TYPED: 'What stands in Attendance changes no pay by itself.', ATTENDANCE: 'Each month has to be closed under Month close first. Nobody types days or hours any more.' }),
    note: (chosen) => (chosen === 'ATTENDANCE' ? 'The first month that is closed has to be set in the company settings, not later than this month. The pay day has to be the 4th or the 5th.' : null),
  },
  ONE_DAY_PAY: {
    kind: 'MONTH', label: 'Pay of one day', startsWith: otherThan('MONTH_DAYS', 'WORKING_DAYS'), valueOf: String,
    choices: withBodies(ONE_DAY_CHOICES, { MONTH_DAYS: '₹18,000 in a month of 30 days: a day is ₹600.', WORKING_DAYS: '₹18,000 in a month with 25 such days: a day is ₹720.' }),
  },
  CUT_LATE: {
    kind: 'MONTH', label: 'Late and early minutes', startsWith: otherThan('true', 'false'), valueOf: (chosen) => chosen === 'true',
    choices: [
      { value: 'false', title: 'They are paid', body: 'Late and early minutes are only shown in Attendance.' },
      { value: 'true', title: 'They are not paid', body: 'The minutes are taken off the pay of the day.' },
    ],
  },
  PAY_DAY: { kind: 'MONTH', isList: true, label: 'Salaries are due on', hint: 'Of the month after the salary month.', startsWith: (now) => String(now ?? ''), valueOf: Number, choices: PAY_DAYS },
  PAYROLL_APPROVAL: {
    kind: 'TODAY', label: 'Who approves payroll',
    // Only the Owner chooses, so it speaks to the Owner.
    choices: [
      { value: 'OWNER', title: 'The Owner', body: 'Changes of pay and accounts count at once, and I am told.' },
      { value: 'HR', title: 'The Owner or HR', body: 'Changes count at once, and I am told. A run with the pay of somebody in HR is always yours.' },
      { value: 'OWNER_ALL', title: 'The Owner, and changes wait until I say yes', body: 'Until then the old amount or account counts. What you change yourself counts at once.' },
    ],
    note: (chosen, now) => (now === 'OWNER_ALL' && chosen !== now ? 'What waits already goes on waiting for you.' : null),
  },
} as const satisfies Record<PaySettingKey, SettingForm>;
