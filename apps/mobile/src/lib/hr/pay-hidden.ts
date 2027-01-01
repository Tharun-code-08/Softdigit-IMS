import { describeError, refusalDetails } from '@/lib/errors';
import { formatMonth } from '@/lib/hr/dates';
import { inOneLine } from '@/lib/hr/job-text';
import type { RunOfMonth } from '@/lib/hr/job-types';
import { isOtherRun, monthOf, type RunType } from '@/lib/hr/payroll-format';

/** Hiding the pay of one person from everybody but the Owner, and showing it again. The website's features/hr/employees/PayHiddenCard. */

/** Months are YYYY-MM. */
export type HidePayResult = {
  payHidden: boolean;
  /** The drafts the person was taken out of; `manualLines` counts the typed lines that went with the payslip. */
  removedFromDrafts: { runId: string; period: string; manualLines: number }[];
  invitationCancelled: boolean;
};

type Run = Pick<RunOfMonth, 'periodYear' | 'periodMonth' | 'method'>;
export const isStillToCome = (firstMonth: string | null, today: string) => firstMonth !== null && firstMonth > today.slice(0, 7);
/** From the first month of the new payroll on the Owner has runs of their own for these people. A run can be there before its month. */
export const ownRunsFrom = (firstMonth: string | null, today: string, runs: readonly Run[] | undefined): string | null =>
  !isStillToCome(firstMonth, today) || runs?.some((run) => run.method === 'FULL' && monthOf(run) === firstMonth) ? firstMonth : null;

export const whoSeesText = (isHidden: boolean, ownRuns: string | null) =>
  isHidden ? `Only you. ${ownRuns ? 'You pay this person with your own run.' : 'No payroll run pays this person: you pay them yourself, outside payroll.'}` : 'You, HR, and everybody who sees salaries.';

/** What follows, said before it is done. `inBooks`: an entry in the books holds the pay. */
export function hideEffects(name: string, { ownRuns, inBooks }: { ownRuns: string | null; inBooks: boolean }): string[] {
  return [
    'Then only you see their pay, bank details and ID numbers, and only you change their mobile number and login.',
    ownRuns
      ? `They go into your own run, with what was typed for them. They are taken out of every draft of HR. What was typed for a month before ${formatMonth(ownRuns)} is lost.`
      : 'No payroll run pays them any more. They are taken out of every draft, with the lines typed for them. You pay them yourself, outside payroll.',
    ...(inBooks ? [`The books keep the entries of the runs that paid ${name}. Whoever can open them can still work this pay out.`] : []),
  ];
}
export const showEffects = (ownRuns: string | null): string[] => [
  ownRuns
    ? 'Everybody who sees salaries sees the pay again, also the amounts of before. Your own runs stay yours.'
    : 'Everybody who sees salaries sees it again, also what was paid before. The person is in the payroll again when payslips are built.',
];

/** A run that has to be finished first. An older server names only the month. */
export type Unfinished = { id?: string; month: string; type?: RunType };
export const unfinishedName = ({ month, type }: Unfinished) => `${type === 'LEAVER' ? 'Leaver run of ' : type === 'EXTRA' ? 'Extra run of ' : ''}${formatMonth(month)}`;

/** The runs that must be finished first, or null for any other refusal. */
export function unfinishedRuns(error: unknown): Unfinished[] | null {
  if (describeError(error).code !== 'RUN_NOT_FINISHED') return null;
  const { runs, periods } = refusalDetails(error);
  if (Array.isArray(runs) && runs.length > 0) return runs as Unfinished[];
  return Array.isArray(periods) && periods.length > 0 ? periods.map((month) => ({ month: String(month) })) : null;
}

export const unfinishedTitle = (name: string, count: number) => `${name} is in ${count === 1 ? 'a run that is' : 'runs that are'} not finished`;
/** A run of the new payroll holds nobody back once it is approved, one of the payroll of before only once it is paid. */
export function whatToFinish(waiting: readonly Unfinished[], runs: readonly Run[] | undefined): string {
  const them = waiting.length === 1 ? 'it' : 'them';
  // Leaver and extra runs are there only in the new payroll.
  const found = waiting.map((one) => (isOtherRun(one) ? { method: 'FULL' } : runs?.find((run) => monthOf(run) === one.month)));
  // Right for both, while nobody knows which one it is.
  if (found.includes(undefined)) return `Send ${them} back to draft.`;
  const [toApprove, toPay] = [true, false].map((isNew) => waiting.filter((_, at) => (found[at]?.method === 'FULL') === isNew));
  if (!toPay.length) return `Send ${them} back to draft, or approve ${them}.`;
  if (!toApprove.length) return `Send ${them} back to draft, or finish the payment.`;
  const named = (some: readonly Unfinished[]) => inOneLine(some.map(unfinishedName));
  return `Send them back to draft. Or approve ${named(toApprove)}, and finish the payment of ${named(toPay)}.`;
}

/** What was taken away with it. Empty: there is nothing more to say than that it is done. */
export function hiddenResult({ removedFromDrafts, invitationCancelled }: HidePayResult): { drafts: string[]; invitation: string | null } {
  return {
    drafts: removedFromDrafts.map(({ period, manualLines }) => `${formatMonth(period)}${manualLines > 0 ? `, together with ${manualLines} typed ${manualLines === 1 ? 'line' : 'lines'}` : ''}`),
    invitation: invitationCancelled ? 'The open invitation to the phone app was cancelled. You can invite this person again yourself.' : null,
  };
}

/** The Owner has hidden the pay while a page with it was open: what was loaded before must not stay on the screen. */
export const isHiddenNow = (error: unknown): boolean => describeError(error).code === 'PAY_HIDDEN';
/**
 * Null in place of pay that is hidden now. As an answer it takes the place of the amounts from before and stays when a later reading fails. A refusal is
 * forgotten then, and the amounts would stand there again. For a page that nothing else tells about it, as the staff record does.
 */
export async function orPayHidden<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (isHiddenNow(error)) return null;
    throw error;
  }
}
