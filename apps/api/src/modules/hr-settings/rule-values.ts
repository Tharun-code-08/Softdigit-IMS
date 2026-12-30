import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { isCalendarDate } from '../../common/config/custom-fields';
import { companyToday } from '../../common/utils/tenant-today';
import type { WorkflowFeature } from '../../common/workflow-engine/ops/feature-flags.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { assertStartMayChange, leaveHasBegun } from '../hr-leave/leave.loader';
import type { UnansweredDays } from '../hr-leave/request-clock';
import { REQUEST_PATHS, type RequestPath } from '../hr-leave/request-turn';
import type { PermissionLimits } from '../hr-permission/permission-count';
import { closeMonths, hasClosedMonth, monthsHaveBegun } from '../hr-setup/month-lock';
import { firstOpenDay, inWords, refused } from '../hr-setup/refusals';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { type RuleKey, ruleOn, type RuleValues } from './company-rules';
import { loadCompanyRules } from './company-rules.loader';
import { possibleContacts } from './hr-contact';
import { lawOn, loadLawValues, TAMIL_NADU } from './law-values';

/** The names of the logins that a setting or its lines mention. */
export type Names = Map<string, string>;
export const NO_LONGER_HERE = 'A former user';

type Form<V> = {
  /** How the history calls the value. */
  field: string;
  /** The value that is kept, or a refusal that names the field. */
  check: (value: unknown, at: { prisma: PrismaService; companyId: string; /** The first day of the change. */ from: Date }) => V | Promise<V>;
  /** The value in words. */
  text: (value: V, names: Names) => string;
  /** The value as the history keeps it. Without it as it is; only for one of several numbers. */
  kept?: (value: V) => string;
  /** Only of a setting that can close: whether it cannot change any more. */
  isClosed?: (db: Prisma.TransactionClient, companyId: string) => Promise<boolean>;
  /** The switch that a value needs beside that of the setting. */
  needs?: (value: V) => WorkflowFeature | null;
  /** Refuses a change of a closed one, or one that does not fit the rest. In the transaction of the change, once it is written. */
  assertMayChange?: (tx: Prisma.TransactionClient, companyId: string, today: Date) => Promise<void>;
};

const NEW_PHONE: Record<RuleValues['NEW_PHONE'], string> = {
  FLAG: 'Flag its check-ins until HR approves the phone',
  ACCEPT: 'Approve it at once and sign the old phone out',
};

const FORGOTTEN_CHECK_OUT: Record<RuleValues['FORGOTTEN_CHECK_OUT'], string> = {
  CLOSE: 'The day ends with the shift, and HR confirms the time',
  LEAVE_OPEN: 'The day stays open until HR enters the time',
};

const FACE_CHECK: Record<RuleValues['FACE_CHECK'], string> = {
  OFF: 'No face check',
  MARK: 'Another face, or none registered, is marked, and the check-in counts',
  HOLD: 'With another face, or none registered, the check-in counts only once HR accepts it',
};

const DAYS_FROM: Record<NonNullable<RuleValues['DAYS_FROM']>, string> = { TYPED: 'HR types them', ATTENDANCE: 'From attendance, once the month is closed' };
const ONE_DAY_PAY: Record<RuleValues['ONE_DAY_PAY'], string> = { MONTH_DAYS: 'The pay divided by all days of the month', WORKING_DAYS: 'The pay divided by the days without the weekly days off' };
/** A month is closed on the 2nd at the earliest, and its run is looked at on another day than it is approved. */
const FIRST_PAY_DAY = 4;

/**
 * With days from attendance the months have to be closed here from then on, and there have to be some days between closing a month and
 * paying it. Asked with every change of one of the three settings, for each day on which one of them begins.
 */
async function assertDaysFit(tx: Prisma.TransactionClient, companyId: string, today: Date): Promise<void> {
  const rules = await loadCompanyRules(tx, companyId);
  const closeFrom = ruleOn(rules, 'CLOSE_FROM', today);
  for (const { validFrom: day } of rules.filter(({ key }) => key === 'DAYS_FROM' || key === 'PAY_DAY')) {
    if (ruleOn(rules, 'DAYS_FROM', day) !== 'ATTENDANCE') continue;
    if (!closeFrom || closeFrom > formatDay(day)) {
      throw refused('value', `Days come from attendance from ${inWords(day)} on. Months have to be closed here from then on: set the first month that is closed first, in the company settings.`);
    }
    if (ruleOn(rules, 'PAY_DAY', day) < FIRST_PAY_DAY) {
      throw refused('value', `With days from attendance a month is closed on the 2nd at the earliest, so the salary can be due on the ${ordinal(FIRST_PAY_DAY)} at the earliest.`);
    }
  }
}

const PAYROLL_APPROVAL: Record<RuleValues['PAYROLL_APPROVAL'], string> = {
  OWNER: 'The Owner. Changes of pay and accounts count at once, and the Owner is told',
  HR: 'The Owner or HR. Changes of pay and accounts count at once, and the Owner is told',
  OWNER_ALL: 'The Owner. Changes of pay and accounts wait until the Owner says yes',
};
/** 1st, 2nd, 3rd, 4th: for the first twenty days of a month. */
const ordinal = (day: number): string => `${day}${['', 'st', 'nd', 'rd'][day] ?? 'th'}`;
const NOT_ENOUGH_LEAVE: Record<RuleValues['NOT_ENOUGH_LEAVE'], string> = { UNPAID: 'The missing days are unpaid', REFUSE: 'The leave is refused' };

const DECIDES: Record<RequestPath, string> = { MANAGER: 'The manager', HR_ONLY: 'Only HR', MANAGER_THEN_HR: 'The manager, and then HR' };
const decides = (field: string): Form<RequestPath> => ({
  field,
  check: (value) => {
    const path = REQUEST_PATHS.find((one) => one === value);
    if (!path) throw refused('value', 'Choose MANAGER, HR_ONLY or MANAGER_THEN_HR.');
    return path;
  },
  text: (value) => DECIDES[value],
});

const MOST_UNANSWERED = 30;
const daysText = (days: number) => (days === 1 ? '1 day' : `${days} days`);
function unanswered(value: unknown): UnansweredDays {
  const { remind, toHr, tellOwner, ...rest } = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof UnansweredDays, unknown>>;
  const days = [remind, toHr, tellOwner];
  const isGood = !Object.keys(rest).length && days.every((one, place) => Number.isInteger(one) && (one as number) > ((days[place - 1] as number) ?? 0));
  if (!isGood || (tellOwner as number) > MOST_UNANSWERED) throw refused('value', `Enter whole days from 1 to ${MOST_UNANSWERED}, each number larger than the one before.`);
  return { remind, toHr, tellOwner } as UnansweredDays;
}

const LIMITS = { longest: [15, 240], perMonth: [1, 31] } as const;
function permissionLimits(value: unknown): PermissionLimits {
  const { longestMinutes, perMonth, ...rest } = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof PermissionLimits, unknown>>;
  const isWithin = (one: unknown, [least, most]: readonly [number, number]) => Number.isInteger(one) && (one as number) >= least && (one as number) <= most;
  if (Object.keys(rest).length || !isWithin(longestMinutes, LIMITS.longest) || !isWithin(perMonth, LIMITS.perMonth)) {
    throw refused('value', `Enter ${LIMITS.longest.join(' to ')} minutes, and ${LIMITS.perMonth.join(' to ')} a month.`);
  }
  return { longestMinutes, perMonth } as PermissionLimits;
}

/** What each setting takes, and how its value reads. */
export const RULE_FORMS: { readonly [K in RuleKey]: Form<RuleValues[K]> } = {
  NEW_PHONE: {
    field: 'value',
    check: (value) => {
      if (value !== 'FLAG' && value !== 'ACCEPT') throw refused('value', 'Choose FLAG or ACCEPT.');
      return value;
    },
    text: (value) => NEW_PHONE[value],
  },
  HR_CONTACT: {
    // The history shows the login behind it by name.
    field: 'userId',
    check: async (value, { prisma, companyId }) => {
      if (value === null) return null;
      const contact = (await possibleContacts(prisma, companyId)).find(({ userId }) => userId === value);
      if (!contact) throw new BadRequestException({ message: 'Choose the Owner or somebody who works for HR.', code: 'CONTACT_NOT_VALID', details: { field: 'value' } });
      return contact.userId;
    },
    text: (value, names) => (value === null ? 'The Owner' : (names.get(value) ?? NO_LONGER_HERE)),
  },
  FORGOTTEN_CHECK_OUT: {
    field: 'value',
    check: (value) => {
      if (value !== 'CLOSE' && value !== 'LEAVE_OPEN') throw refused('value', 'Choose CLOSE or LEAVE_OPEN.');
      return value;
    },
    text: (value) => FORGOTTEN_CHECK_OUT[value],
  },
  CORRECTION_DAYS: {
    field: 'value',
    check: (value) => {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 31) throw refused('value', 'Enter a whole number from 1 to 31.');
      return value;
    },
    text: (value) => (value === 1 ? '1 day back' : `${value} days back`),
  },
  FACE_CHECK: {
    field: 'faceCheck',
    check: (value) => {
      if (value !== 'OFF' && value !== 'MARK' && value !== 'HOLD') throw refused('value', 'Choose OFF, MARK or HOLD.');
      return value;
    },
    text: (value) => FACE_CHECK[value],
  },
  LEAVE_YEAR_START: {
    field: 'leaveYearStart',
    check: (value) => {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 12) throw refused('value', 'Choose a month.');
      return value;
    },
    text: (month) => new Date(Date.UTC(2000, month - 1, 1)).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'UTC' }),
    isClosed: leaveHasBegun,
    assertMayChange: assertStartMayChange,
  },
  LEAVE_FROM: {
    field: 'leaveFrom',
    check: async (value, { prisma, companyId }) => {
      const today = await companyToday(prisma, companyId);
      const [first, last] = [firstOpenDay(today), new Date(Date.UTC(today.getUTCFullYear() + 1, today.getUTCMonth(), 1))];
      const isOpen = typeof value === 'string' && isCalendarDate(value) && value.endsWith('-01') && value >= formatDay(first) && value <= formatDay(last);
      if (!isOpen) throw refused('value', `Choose the first day of a month, from ${inWords(first)} to ${inWords(last)}.`);
      return value;
    },
    text: (value) => (value === null ? 'Not set' : inWords(parseDay(value))),
    isClosed: leaveHasBegun,
    assertMayChange: assertStartMayChange,
  },
  NOT_ENOUGH_LEAVE: {
    field: 'notEnoughLeave',
    check: (value) => {
      if (value !== 'UNPAID' && value !== 'REFUSE') throw refused('value', 'Choose UNPAID or REFUSE.');
      return value;
    },
    text: (value) => NOT_ENOUGH_LEAVE[value],
  },
  DECIDES_LEAVE: decides('decidesLeave'),
  DECIDES_CORRECTION: decides('decidesCorrection'),
  DECIDES_PERMISSION: decides('decidesPermission'),
  PERMISSION_LIMITS: {
    field: 'permissionLimits',
    check: permissionLimits,
    text: ({ longestMinutes, perMonth }) => `At most ${longestMinutes} minutes each, ${perMonth} a month`,
    kept: ({ longestMinutes, perMonth }) => `${longestMinutes}, ${perMonth}`,
  },
  UNANSWERED: {
    field: 'unanswered',
    check: unanswered,
    text: ({ remind, toHr, tellOwner }) => `Reminder after ${daysText(remind)}, to HR after ${daysText(toHr)}, the Owner is told after ${daysText(tellOwner)}`,
    kept: ({ remind, toHr, tellOwner }) => `${remind}, ${toHr}, ${tellOwner}`,
  },
  CLOSE_FROM: {
    field: 'closeFrom',
    check: async (value, { prisma, companyId }) => {
      const today = await companyToday(prisma, companyId);
      const [first, last] = [firstOpenDay(today), new Date(Date.UTC(today.getUTCFullYear() + 1, today.getUTCMonth(), 1))];
      const isOpen = typeof value === 'string' && isCalendarDate(value) && value.endsWith('-01') && value >= formatDay(first) && value <= formatDay(last);
      if (!isOpen) throw refused('value', `Choose the first day of a month, from ${inWords(first)} to ${inWords(last)}.`);
      return value;
    },
    text: (value) => (value === null ? 'Not set' : inWords(parseDay(value))),
    isClosed: hasClosedMonth,
    assertMayChange: async (tx, companyId, today) => {
      await closeMonths(tx, companyId);
      if (await hasClosedMonth(tx, companyId)) throw monthsHaveBegun();
      await assertDaysFit(tx, companyId, today);
    },
  },
  DAYS_FROM: {
    field: 'value',
    check: (value) => {
      if (value !== 'TYPED' && value !== 'ATTENDANCE') throw refused('value', 'Choose TYPED or ATTENDANCE.');
      return value;
    },
    text: (value) => (value === null ? 'Nobody has chosen yet' : DAYS_FROM[value]),
    needs: (value) => (value === 'ATTENDANCE' ? 'hr-month-close' : null),
    assertMayChange: assertDaysFit,
  },
  ONE_DAY_PAY: {
    field: 'value',
    check: (value) => {
      if (value !== 'MONTH_DAYS' && value !== 'WORKING_DAYS') throw refused('value', 'Choose MONTH_DAYS or WORKING_DAYS.');
      return value;
    },
    text: (value) => ONE_DAY_PAY[value],
  },
  CUT_LATE: {
    field: 'cutLate',
    check: (value) => {
      if (typeof value !== 'boolean') throw refused('value', 'Say true or false.');
      return value;
    },
    text: (value) => (value ? 'Late and early minutes are not paid' : 'Late and early minutes are paid'),
  },
  PAY_DAY: {
    field: 'value',
    check: async (value, { prisma, from }) => {
      const { latest } = lawOn(await loadLawValues(prisma), 'PAY_DAY', TAMIL_NADU, from)!;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > latest) {
        throw refused('value', `Choose a day from 1 to ${latest}. In Tamil Nadu the salary is due on the ${ordinal(latest)} at the latest.`);
      }
      return value;
    },
    text: (value) => `The ${ordinal(value)} of the month after`,
    assertMayChange: assertDaysFit,
  },
  PAYROLL_APPROVAL: {
    field: 'value',
    check: (value) => {
      if (value !== 'OWNER' && value !== 'HR' && value !== 'OWNER_ALL') throw refused('value', 'Choose OWNER, HR or OWNER_ALL.');
      return value;
    },
    text: (value) => PAYROLL_APPROVAL[value],
  },
};
