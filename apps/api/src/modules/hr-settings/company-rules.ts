import type { WorkflowFeature } from '../../common/workflow-engine/ops/feature-flags.service';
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
};
export type RuleKey = keyof RuleValues;

/** What a setting takes and how it reads stands in rule-values.ts. */
type Rule<V> = {
  /** Holds without a line. */
  start: V;
  /** HR: with employee:write, and only the Owner and HR in a company with an HR role. OWNER: nobody but the Owner. */
  whoMayChange: 'HR' | 'OWNER';
  /** NOW: a change always holds from today. DAY: from today or a later day. */
  starts: 'NOW' | 'DAY';
  /** The switch the setting came with. For a company without it there is no such setting. */
  feature?: WorkflowFeature;
};

export const COMPANY_RULES: { readonly [K in RuleKey]: Rule<RuleValues[K]> } = {
  NEW_PHONE: { start: 'FLAG', whoMayChange: 'HR', starts: 'DAY' },
  HR_CONTACT: { start: null, whoMayChange: 'HR', starts: 'NOW' },
  FORGOTTEN_CHECK_OUT: { start: 'CLOSE', whoMayChange: 'HR', starts: 'DAY', feature: 'hr-attendance' },
  CORRECTION_DAYS: { start: 7, whoMayChange: 'HR', starts: 'DAY', feature: 'hr-attendance' },
  LEAVE_YEAR_START: { start: 1, whoMayChange: 'HR', starts: 'NOW', feature: 'hr-leave' },
  LEAVE_FROM: { start: null, whoMayChange: 'HR', starts: 'NOW', feature: 'hr-leave' },
};

export const RULE_KEYS = Object.keys(COMPANY_RULES) as RuleKey[];

export type RuleLine = { key: string; value: unknown; validFrom: Date };

/** The value of a setting on a day. */
export function ruleOn<K extends RuleKey>(lines: readonly RuleLine[], key: K, day: Date): RuleValues[K] {
  const line = versionOn(lines.filter((one) => one.key === key), day);
  return (line ? line.value : COMPANY_RULES[key].start) as RuleValues[K];
}
