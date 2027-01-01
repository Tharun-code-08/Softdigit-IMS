import type { HrRequest } from '@/lib/hr/answer-request';
import type { DayRef, HandResult } from '@/lib/hr/attendance-types';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { HalfChoice } from '@/lib/hr/month-text';
import type { ClosingMonth } from '@/lib/hr/month-types';

/** What is sent to close days and to open them again, and what is read again after it. The website's hooks/use-hr-months. */
const PATH = '/hr-months';
const idOf = encodeURIComponent;

/** A closed month changes what can be done with every day, leave and permission. */
export const MONTH_CHANGES = [hrKeys.months, hrKeys.attendance, hrKeys.histories, hrKeys.leave, hrKeys.permission, hrKeys.settings] as const;

/** The server works through everybody at once, and waits for changes that are running. */
const CLOSING_MS = 120_000;

/** `key`: made once for each press, so that sending it twice closes once. */
export const lockMonthRequest = (month: string, key: string): HrRequest => ({ path: `${PATH}/${month}/lock`, body: { key }, isOne: true, timeoutMs: CLOSING_MS });
export const reopenMonthRequest = ({ month, version }: Pick<ClosingMonth, 'month' | 'version'>, reason: string): HrRequest => ({
  path: `${PATH}/${month}/reopen`, body: { ...(version !== null && { version }), reason }, isOne: true, timeoutMs: CLOSING_MS,
});
/** `unsettled`: how the days count that nobody settled. The server asks for it with DAYS_NOT_SETTLED. */
export const lockPersonRequest = (employeeId: string, body: { key: string; unsettled?: HandResult }): HrRequest => ({ path: `${PATH}/people/${idOf(employeeId)}/lock`, body, isOne: true, timeoutMs: CLOSING_MS });
export const reopenPersonRequest = (employeeId: string, reason: string): HrRequest => ({ path: `${PATH}/people/${idOf(employeeId)}/reopen`, body: { reason }, isOne: true, timeoutMs: CLOSING_MS });
export const DAYS_NOT_SETTLED = 'DAYS_NOT_SETTLED';

/** Without a reason nothing is saved: the server only says what it would change. A half that stays as it is is left out. */
export const paidDayRequest = ({ employeeId, date }: DayRef, { first, second }: { first: HalfChoice; second: HalfChoice }, reason?: string): HrRequest => ({
  path: `${PATH}/paid-days`,
  body: { employeeId, date, ...(first !== 'SAME' && { first }), ...(second !== 'SAME' && { second }), ...(reason === undefined ? { preview: true } : { reason, preview: false }) },
  isOne: true,
  ...(reason === undefined ? { preview: true as const } : {}),
});
export const takeBackPaidRequest = (id: string, reason: string): HrRequest => ({ path: `${PATH}/paid-days/${idOf(id)}/take-back`, body: { reason }, isOne: true });
