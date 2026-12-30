import type { WorkflowFeature } from '../../common/workflow-engine/ops/feature-flags.service';
import type { UnansweredDays } from '../hr-leave/request-clock';
import type { RequestPath } from '../hr-leave/request-turn';
import type { PermissionLimits } from '../hr-permission/permission-count';
import { versionOn } from '../hr-setup/shift-times';

/**
 * The settings of HR that hold from a day on. No database here. Every part asks ruleOn for the value of a day, and
 * loadCompanyRules fetches what goes in. A switch that is off changes nothing: a saved value goes on. Every date is a
 * calendar day at UTC midnight, as `@db.Date` columns hold it.
 */
export type RuleValues = {
  /** What happens with another phone of somebody who has one. FLAG: it waits, and its check-ins have a mark. ACCEPT: it is approved. Asked for the day the server first sees it. */
  NEW_PHONE: 'FLAG' | 'ACCEPT';
  /** The login that stands for HR; null: the Owner. Only hrContact asks for it, because the login must still fit. */
  HR_CONTACT: string | null;
  /** The end of a day with a shift, once the last time for the check-out is over. CLOSE: the end of the shift, until HR says more. LEAVE_OPEN: none, and the day waits for HR. Asked for the day of the shift. */
  FORGOTTEN_CHECK_OUT: 'CLOSE' | 'LEAVE_OPEN';
  /** How many days before today a person can ask HR to correct, 1 to 31. Asked for the day on which the server has the request. */
  CORRECTION_DAYS: number;
  /** The month with which the leave year starts, 1 to 12. */
  LEAVE_YEAR_START: number;
  /** The first day on which leave is kept here, the first of a month such as 2027-01-01; null: not set, and no leave yet. */
  LEAVE_FROM: string | null;
  /** What happens with leave that the balance does not cover. UNPAID: the days that are missing are unpaid. REFUSE: it is not recorded. Asked for the day on which it is recorded. */
  NOT_ENOUGH_LEAVE: 'UNPAID' | 'REFUSE';
  /** Who decides about a request for leave. Asked for the day on which the server has the request, like the next two. */
  DECIDES_LEAVE: RequestPath;
  /** The same for a correction. Only with the switch hr-leave: without it managers have no inbox, and HR decides. */
  DECIDES_CORRECTION: RequestPath;
  DECIDES_PERMISSION: RequestPath;
  /** How long one permission can be paid, and how many a month. Asked for the day on which the server has the request. */
  PERMISSION_LIMITS: PermissionLimits;
  /** After how many days without an answer the one who has a request is reminded, HR gets it, and the Owner is told. */
  UNANSWERED: UnansweredDays;
  /** The first month that is closed here, by its first day such as 2027-01-01; null: none yet. Days before it are in no copy. */
  CLOSE_FROM: string | null;
  /** Where the days of a month come from for the pay. TYPED: HR types them. ATTENDANCE: from the month as it was closed. Null: nobody has chosen yet. */
  DAYS_FROM: 'TYPED' | 'ATTENDANCE' | null;
  /** What one day of a month is worth, for days from attendance. MONTH_DAYS: the pay divided by all days of the month. WORKING_DAYS: by those that are no weekly day off. */
  ONE_DAY_PAY: 'MONTH_DAYS' | 'WORKING_DAYS';
  /** Whether late and early minutes are not paid, for days from attendance. */
  CUT_LATE: boolean;
  /** The day of the next month on which the pay of a month is due, before Sundays and holidays move it. Asked for the first day of the month that is paid. */
  PAY_DAY: number;
  /**
   * Who approves a payroll run. OWNER, OWNER_ALL: nobody but the Owner. HR: also somebody who works for HR, when it holds the pay of nobody in HR.
   * And what happens with a change of pay or of an account by anybody but the Owner. OWNER, HR: it counts at once, and the Owner is told. OWNER_ALL: it waits
   * until the Owner says yes. Asked for the day of the approval or the change.
   */
  PAYROLL_APPROVAL: 'OWNER' | 'HR' | 'OWNER_ALL';
  /**
   * Whether the photo of a check-in is compared with the registered picture. MARK: another face, and somebody without a picture, are shown
   * to HR, and the check-in counts. HOLD: such a check-in does not count until HR accepts it. Asked for the day of the tap.
   */
  FACE_CHECK: 'OFF' | 'MARK' | 'HOLD';
};
export type RuleKey = keyof RuleValues;

/** The rights it takes to see and to change a setting. */
export const RULE_RIGHTS = {
  PEOPLE: { see: 'employee:write', change: 'employee:write' },
  PAYROLL: { see: 'payroll:read', change: 'payroll:manage' },
} as const;

/** What a setting takes and how it reads stands in rule-values.ts. */
type Rule<V> = {
  /** Holds without a line. */
  start: V;
  part: keyof typeof RULE_RIGHTS;
  /** HR: with the right of its part; one about people only by the Owner and HR in a company with an HR role. OWNER: nobody but the Owner. */
  whoMayChange: 'HR' | 'OWNER';
  /** NOW: a change always holds from today. DAY: from today or a later day. MONTH: from a month on that the new payroll can start with, and once it has a finished run, only from a later month on. */
  starts: 'NOW' | 'DAY' | 'MONTH';
  /** The switch the setting came with. For a company without it there is no such setting. */
  feature?: WorkflowFeature;
  /** Whether a change of it needs a fresh code. */
  needsCode?: boolean;
};

export const COMPANY_RULES: { readonly [K in RuleKey]: Rule<RuleValues[K]> } = {
  NEW_PHONE: { start: 'FLAG', part: 'PEOPLE', whoMayChange: 'HR', starts: 'DAY' },
  HR_CONTACT: { start: null, part: 'PEOPLE', whoMayChange: 'HR', starts: 'NOW' },
  FORGOTTEN_CHECK_OUT: { start: 'CLOSE', part: 'PEOPLE', whoMayChange: 'HR', starts: 'DAY', feature: 'hr-attendance' },
  CORRECTION_DAYS: { start: 7, part: 'PEOPLE', whoMayChange: 'HR', starts: 'DAY', feature: 'hr-attendance' },
  FACE_CHECK: { start: 'OFF', part: 'PEOPLE', whoMayChange: 'HR', starts: 'DAY', feature: 'hr-face' },
  LEAVE_YEAR_START: { start: 1, part: 'PEOPLE', whoMayChange: 'HR', starts: 'NOW', feature: 'hr-leave' },
  LEAVE_FROM: { start: null, part: 'PEOPLE', whoMayChange: 'HR', starts: 'NOW', feature: 'hr-leave' },
  NOT_ENOUGH_LEAVE: { start: 'UNPAID', part: 'PEOPLE', whoMayChange: 'HR', starts: 'DAY', feature: 'hr-leave' },
  DECIDES_LEAVE: { start: 'MANAGER', part: 'PEOPLE', whoMayChange: 'HR', starts: 'DAY', feature: 'hr-leave' },
  DECIDES_CORRECTION: { start: 'MANAGER', part: 'PEOPLE', whoMayChange: 'HR', starts: 'DAY', feature: 'hr-leave' },
  DECIDES_PERMISSION: { start: 'MANAGER', part: 'PEOPLE', whoMayChange: 'HR', starts: 'DAY', feature: 'hr-permission' },
  PERMISSION_LIMITS: { start: { longestMinutes: 120, perMonth: 2 }, part: 'PEOPLE', whoMayChange: 'HR', starts: 'DAY', feature: 'hr-permission' },
  UNANSWERED: { start: { remind: 1, toHr: 2, tellOwner: 4 }, part: 'PEOPLE', whoMayChange: 'HR', starts: 'DAY', feature: 'hr-leave' },
  CLOSE_FROM: { start: null, part: 'PEOPLE', whoMayChange: 'HR', starts: 'NOW', feature: 'hr-month-close' },
  DAYS_FROM: { start: null, part: 'PAYROLL', whoMayChange: 'HR', starts: 'MONTH', feature: 'hr-payroll' },
  ONE_DAY_PAY: { start: 'MONTH_DAYS', part: 'PAYROLL', whoMayChange: 'HR', starts: 'MONTH', feature: 'hr-payroll' },
  CUT_LATE: { start: false, part: 'PAYROLL', whoMayChange: 'HR', starts: 'MONTH', feature: 'hr-payroll' },
  PAY_DAY: { start: 5, part: 'PAYROLL', whoMayChange: 'HR', starts: 'MONTH', feature: 'hr-payroll' },
  PAYROLL_APPROVAL: { start: 'OWNER', part: 'PAYROLL', whoMayChange: 'OWNER', starts: 'NOW', feature: 'hr-payroll', needsCode: true },
};

export const RULE_KEYS = Object.keys(COMPANY_RULES) as RuleKey[];

export type RuleLine = { key: string; value: unknown; validFrom: Date };

/** The value of a setting on a day. */
export function ruleOn<K extends RuleKey>(lines: readonly RuleLine[], key: K, day: Date): RuleValues[K] {
  const line = versionOn(lines.filter((one) => one.key === key), day);
  return (line ? line.value : COMPANY_RULES[key].start) as RuleValues[K];
}
