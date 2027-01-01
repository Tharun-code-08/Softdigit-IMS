import { describeError, refusalDetails } from '@/lib/errors';
import type { HrRequest } from '@/lib/hr/answer-request';
import { monthsBetween } from '@/lib/hr/dates';
import type { LastPay } from '@/lib/hr/home-types';
import type { ListedRun } from '@/lib/hr/pay-types';
import { isOtherRun, people, periodOf } from '@/lib/hr/payroll-format';
import type { PersonRef } from '@/lib/hr/people';
import type { NotCalculated, OpenPerson } from '@/lib/hr/run-types';
import type { RunNotice } from '@/lib/hr/run-view';

/** Starting a run, calculating it and deleting a draft. The website's payroll RunsPage, OwnRunButton, run/OtherRunDialogs and the reports of RunPage and month/MonthRun. */

const RUNS = '/payroll/runs';
/** The server works out a whole run. */
const STEP_MS = 120_000;

/** `ownerOnly`: the Owner's own run, for the people whose pay is hidden. There is one of each a month, so a second try starts no second one. */
export const startMonthRequest = (month: string, ownerOnly: boolean): HrRequest => ({ path: RUNS, body: { ...periodOf(month), ...(ownerOnly ? { ownerOnly: true } : {}) }, isOne: true });
/** Without the key, which goes by it. */
export const leaverRun = (employeeId: string) => ({ type: 'LEAVER' as const, employeeIds: [employeeId] });
export type ExtraForm = { month: string; people: PersonRef[]; isHidden: boolean };
export const extraRun = ({ month, people: chosen, isHidden }: ExtraForm) => ({ type: 'EXTRA' as const, ...periodOf(month), employeeIds: chosen.map(({ id }) => id), ...(isHidden ? { ownerOnly: true as const } : {}) });
export const extraProblems = ({ month, people: chosen }: ExtraForm): Record<string, string> => ({ ...(month ? {} : { month: 'Choose a month.' }), ...(chosen.length ? {} : { people: 'Choose at least one person.' }) });
export const startOtherRequest = (run: ReturnType<typeof leaverRun> | ReturnType<typeof extraRun>, key: string): HrRequest => ({ path: RUNS, body: { ...run, key }, isOne: true });
/** Before another run is started while nobody knows what became of the last try. */
export const ANOTHER_RUN = { title: 'Start this run as well?', message: 'Your last try got no answer, so that run may be there already. Look in the list of runs first, or there can be two.', confirmLabel: 'Start it as well', cancelLabel: 'Go back' };
/** From the first month of the new payroll to this one, the newest first. */
export const extraMonths = (firstMonth: string, today: string): string[] => monthsBetween(firstMonth, today.slice(0, 7));

/** The address on the website by the id, for one that was just started: a month is looked up in the list, which does not have it yet. */
export const runByIdPath = (id: string) => `/hr/payroll/runs/${encodeURIComponent(id)}`;
/** The run that is there already. The refusal names it only to whoever may see it. */
export function existingRunIn(error: unknown): string | null {
  const { recordId, id, run } = refusalDetails(error);
  const found = (run as { id?: unknown } | null | undefined)?.id ?? id ?? recordId;
  return describeError(error).code === 'DUPLICATE_RECORD' && typeof found === 'string' ? found : null;
}

/** The monthly run of HR for a month, or with `isOwn` that of the Owner. */
export const runOfMonth = (runs: readonly ListedRun[], month: string, isOwn: boolean): ListedRun | undefined => runs.find((run) => run.month === month && !isOtherRun(run) && (run.ownerOnly === true) === isOwn);
/** The months that the website offers: of last year, this one and the next. */
export const startMonths = (today: string): { min: string; max: string } => ({ min: `${Number(today.slice(0, 4)) - 1}-01`, max: `${Number(today.slice(0, 4)) + 1}-12` });

/** Whose last pay may be started by whoever reads this: first those whose pay is open, then those of whom only leave, notice pay or gratuity can be. */
export function lastPaysFirst(lastPays: readonly LastPay[], isOwn: (employeeId: string) => boolean): LastPay[] {
  const others = lastPays.filter(({ id }) => !isOwn(id));
  return [...others.filter(({ payOpen }) => payOpen), ...others.filter(({ payOpen }) => !payOpen)];
}
/** In the place of a person in the list: somebody else is searched for. */
export const SOMEBODY_ELSE = 'ELSE';
export type LeaverForm = { chosen: string; person: PersonRef | null };
/** Who is meant. `named`: the person of the address, once they are loaded. Without the right to see the staff only the list is left. */
export function leaverOf({ chosen, person }: LeaverForm, { listed, named, maySearch }: { listed: readonly Pick<LastPay, 'id'>[]; named: PersonRef | undefined; maySearch: boolean }): { isElse: boolean; person: PersonRef | null; id: string | undefined } {
  const isListed = listed.some(({ id }) => id === chosen);
  const isElse = maySearch && (chosen === SOMEBODY_ELSE || (!isListed && chosen !== '') || listed.length === 0);
  const other = person ?? (!isListed && named ? named : null);
  return { isElse, person: other, id: isElse ? other?.id : isListed ? chosen : undefined };
}

// Calculating.

export const calculateRequest = (runId: string): HrRequest => ({ path: `${RUNS}/${encodeURIComponent(runId)}/generate`, isOne: true, timeoutMs: STEP_MS });
/** What it did. `manualLines`: how many typed lines went with a payslip that was taken out. */
export type Built = { created: number; removed?: { employeeId: string; name: string; employeeCode: string; manualLines: number }[]; notCalculated?: (NotCalculated | OpenPerson)[] };
const removedText = ({ name, employeeCode, manualLines }: NonNullable<Built['removed']>[number]) => `${name} (${employeeCode})${manualLines > 0 ? `, together with ${manualLines} typed ${manualLines === 1 ? 'line' : 'lines'}` : ''}`;

/** `open`: how many are not calculated now. Who they are, and why, stands in the lists above the payslips. */
export function builtNotice({ created, removed = [], notCalculated = [] }: Built, { isFull, open = notCalculated.length }: { isFull: boolean; open?: number }): RunNotice {
  const message = [
    ...(removed.length ? [`Taken out of this run: ${removed.map(removedText).join(isFull ? ', ' : '; ')}.`] : []),
    ...(open > 0 ? [`${people(open)} not calculated. ${isFull ? 'The names and reasons are under Payslips.' : 'The names and reasons are below.'}`] : []),
  ].join('\n');
  return { tone: 'success', title: isFull ? `Calculated for ${people(created)}.` : `Payslips built for ${people(created)}.`, ...(message ? { message } : {}) };
}

/** Only the draft of a leaver or an extra run. Everything that was typed for the run goes with it. */
export const deleteRunRequest = (runId: string): HrRequest => ({ method: 'DELETE', path: `${RUNS}/${encodeURIComponent(runId)}`, isOne: true });

type Said = { not: string; look: string };
export const STARTING: Said = { not: 'The run was not started.', look: 'Look in the list of runs whether it is there now.' };
export const CALCULATING: Said = { not: 'The run was not calculated.', look: 'Look below whether it was calculated.' };
export const BUILDING: Said = { not: 'The payslips were not built.', look: 'Look below whether they were built.' };
export const DELETING: Said = { not: 'The draft was not deleted.', look: 'Look in the list of runs whether it is still there.' };
