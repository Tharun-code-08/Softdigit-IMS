import { ConflictException, NotFoundException } from '@nestjs/common';
import { parseDay } from '../payroll/pay-lines';
import { type ClosedMonth, monthInWords, paidToOthers } from '../hr-setup/month-lock';
import { inWords } from '../hr-setup/refusals';
import type { Blocker } from './blockers';

/** Why a month cannot be closed or opened again. The page reads the code, people read the message. */
const conflict = (code: string, message: string, details?: object) => new ConflictException({ code, message, ...(details && { details }) });
const name = (month: string) => monthInWords(parseDay(`${month}-01`));

export const WHY_NOT = ['NO_FIRST_MONTH', 'BEFORE_FIRST_MONTH', 'TOO_EARLY', 'EARLIER_MONTH', 'ALREADY_LOCKED', 'NOT_LOCKED', 'LATER_MONTH', 'RUN_NOT_DRAFT', 'MONTH_PAID'] as const;
export type WhyNot = (typeof WHY_NOT)[number];
const SENTENCE: Record<WhyNot, (month: string) => string> = {
  NO_FIRST_MONTH: () => 'Set the first month that is closed here first, in the company settings.',
  BEFORE_FIRST_MONTH: (month) => `${name(month)} lies before the first month that is closed here.`,
  TOO_EARLY: (month) => `${name(month)} can be closed from the 2nd of the next month on. Until then its last day is still open.`,
  EARLIER_MONTH: () => 'Months are closed in order. An earlier one is still open, or somebody has open days in it.',
  ALREADY_LOCKED: (month) => `${name(month)} is closed already.`,
  NOT_LOCKED: (month) => `${name(month)} is not closed.`,
  LATER_MONTH: () => 'A later month is closed. Open that one again first.',
  RUN_NOT_DRAFT: () => 'The payroll of this month is in review or approved. Send it back first.',
  MONTH_PAID: () => 'This month is paid, so it stays closed. Change single days of it instead.',
};
export const whyNotText = (code: WhyNot, month: string): string => SENTENCE[code](month);
export const personHasOpenDays = ({ name, employeeCode, month }: { name: string; employeeCode: string; month: string }, others: number) =>
  `${name} (${employeeCode}) has days in ${monthInWords(parseDay(`${month}-01`))} that are not closed${others ? `, and ${others} more ${others === 1 ? 'person has' : 'people have'} such days` : ''}. Close them with "Close one person".`;
export const cannotBecause = ({ code, text }: { code: WhyNot; text: string }) => conflict(code, text);
export const cannot = (code: WhyNot, month: string) => cannotBecause({ code, text: whyNotText(code, month) });
/** The Owner's own run uses the days. Only the Owner is told so. */
export const ownRunStands = (month: string): { code: WhyNot; text: string } => ({ code: 'RUN_NOT_DRAFT', text: `Your own run for ${name(month)} is in review or approved. Send it back first.` });
/** The same once somebody was paid from it. Its days change nowhere. */
export const ownRunPaid = (month: string): { code: WhyNot; text: string } => ({ code: 'MONTH_PAID', text: `Your own run for ${name(month)} has paid somebody, so the month stays closed.` });
/** The payroll of a later month pays this one for somebody whom its own run did not have. Both are months such as 2026-12. */
export const laterRunStands = (run: string, month: string): { code: WhyNot; text: string } => ({ code: 'RUN_NOT_DRAFT', text: `The payroll of ${name(run)} pays days of ${name(month)}, and is in review or approved. Send it back first.` });
/** The same once somebody was paid from it: it does not go back any more. A day of the Owner's own run changes nowhere. */
export const laterRunPaid = (run: string, month: string, isOwn: boolean): { code: WhyNot; text: string } =>
  ({ code: 'MONTH_PAID', text: `Days of ${name(month)} are paid by ${isOwn ? 'your own run' : 'the payroll'} for ${name(run)}, so ${name(month)} stays closed.${isOwn ? '' : ' Change single days of the people it paid instead.'}` });
/** What everybody else is told then. */
export const onlyOwnerOpens = () => conflict('OWNER_DECIDES', 'Only the Owner can open this month again now.');

/** `first`: the first day with something open, for one person, whose days nobody else lists. */
export const notReady = (counts: Partial<Record<Blocker, number>>, first?: string) =>
  conflict('MONTH_NOT_READY', first ? `Something is still open for this person, the first on ${inWords(parseDay(first))}. Settle it first.` : 'Something is still open. Settle it first, then close the month.', { counts, first });
export const noOpenDays = () => conflict('NO_OPEN_DAYS', 'This person has no open days to close.');
export const noLastDay = () => conflict('NO_LAST_DAY', 'Enter the last working day first. Somebody who stays is closed with the month.');
export const lastDayToCome = () => conflict('TOO_EARLY', 'The last working day is not over yet.');
export const noSuchDay = () => new NotFoundException({ code: 'NOT_FOUND', message: 'This closed day was not found. Load the page again.' });
/** For the person of the day. The Owner is also told where hidden pay or an own run keeps the month closed; others hear it when they open it. */
export function notPaid(closed: ClosedMonth | null, isOwner: boolean) {
  const say = (message: string) => conflict('MONTH_NOT_PAID', message);
  if (isOwner && closed?.isPaidByOwnRun) return say(`Your own run has paid ${monthInWords(parseDay(closed.month))} to this person, so the closed day stays. Type the difference on the next payslip.`);
  if (closed?.isPaidToOthers || (isOwner && closed?.isPaidToAnybody)) return say(paidToOthers(closed.month));
  return say('This month is not paid. Open it again, and change the day itself.');
}
export const tooLongAgo = () => conflict('TOO_LONG_AGO', 'A paid day can change for 12 months after its month.');
export const noChange = () => conflict('NOTHING_CHANGED', 'The day has these two halves already.');
export const nothingToKeep = () => conflict('NOTHING_CHANGED', 'The day is as it was closed, so there is nothing to keep any more. Load the page again.');
export const leaveStays = (field: string) => conflict('LEAVE_STAYS', 'This half is paid leave. Leave of a paid month cannot change here.', { field });
export const bothHalves = (field: string) => conflict('BOTH_HALVES', 'Nobody settled this day before it was closed. Say how both halves count.', { field });
/** `days`: closed for everybody else, and in no copy of this person. */
export const daysNotSettled = (days: string[]) =>
  conflict('DAYS_NOT_SETTLED', `Nobody settled ${days.length === 1 ? inWords(parseDay(days[0])) : `${days.length} days of this person, the first on ${inWords(parseDay(days[0]))}`}, and ${days.length === 1 ? 'it' : 'they'} can no longer change. Say how ${days.length === 1 ? 'it counts' : 'they count'}.`, { days });
export const onlyWorkingDays = () => conflict('NOT_A_WORKING_DAY', 'Only a day with a shift can change here.');
