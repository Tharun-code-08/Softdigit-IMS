import { companyToday } from '@/lib/hr/clock';
import { formatDate, formatDay, formatMonth, longDate, longDayText } from '@/lib/hr/dates';
import { employeePath } from '@/lib/hr/hr-links';
import { paySetupPath, payslipPath } from '@/lib/hr/hr-pages';
import { dayOf } from '@/lib/hr/job-text';
import type { ListedRun, RunStatus } from '@/lib/hr/pay-types';
import { isLateRun, isOtherRun, people, type RunPart } from '@/lib/hr/payroll-format';
import { isFullRun, type FullPayslip, type FullRun, type NotCalculated, type OldRun, type PayrollRun, type RunAction } from '@/lib/hr/run-types';

/** The list of the runs, and what the page of one shows. The website's features/hr/payroll RunsPage, RunPage and month/MonthRun. */

// The list.

/** Which of them the list shows, in its address. */
export const RUN_SHOWS = ['review', 'pay', 'own', 'other'] as const;
export type RunShow = (typeof RUN_SHOWS)[number];
/** Approved, and not everybody is paid. A run of the payroll of before says nothing of payments until all of it is paid. */
export const isToPay = ({ status, paid }: Pick<ListedRun, 'status' | 'paid'>) => status === 'APPROVED' && paid !== 'ALL';
const SHOWS: Record<RunShow, { label: string; has: (run: ListedRun) => boolean }> = {
  review: { label: 'Waiting for approval', has: ({ status }) => status === 'REVIEW' },
  pay: { label: 'To pay', has: isToPay },
  own: { label: 'Your own runs', has: ({ ownerOnly }) => ownerOnly === true },
  other: { label: 'Leaver and extra runs', has: isOtherRun },
};
export const shownRuns = (runs: readonly ListedRun[], show: RunShow | undefined): ListedRun[] => runs.filter((run) => !show || SHOWS[show].has(run));
/** Those that find something, each with how many, and the one that is open. Never a 0: not everybody is told of every run. */
export function runChips(runs: readonly ListedRun[], show: RunShow | undefined): { value: string; label: string }[] {
  const chips = RUN_SHOWS.map((value) => ({ value, count: shownRuns(runs, value).length })).filter(({ value, count }) => count > 0 || value === show);
  return chips.length ? [{ value: '', label: 'All runs' }, ...chips.map(({ value, count }) => ({ value, label: count > 0 ? `${SHOWS[value].label} (${count})` : SHOWS[value].label }))] : [];
}
/** "Asha Rao, Bala Kumar, Devi Nair and 9 more" */
export function runPeopleText(inIt: readonly { name: string }[]): string {
  const names = inIt.map(({ name }) => name);
  return `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;
}
/** An approved run can be one in which nobody gets money, or nobody else whom this person sees. */
const isNobodyLeft = ({ paid }: Pick<ListedRun, 'paid'>) => paid === 'ALL';
/** When the pay is due. Nobody is told to pay by a run that is paid. */
export function dueInList(run: ListedRun, today: string = companyToday()): string | null {
  if (run.status === 'APPROVED' && isNobodyLeft(run)) return 'Nobody in your list is left to pay';
  if (!run.payDue || run.status === 'PAID') return null;
  const day = formatDay(run.payDue);
  if (run.paid === undefined) return `Salaries due ${day}`;
  return `${isLateRun(run, today) ? 'Late. ' : ''}Pay by ${day}`;
}

// One run.

export const STATUS_LABEL: Record<RunStatus, string> = { DRAFT: 'Draft', REVIEW: 'In review', APPROVED: 'Approved', PAID: 'Paid' };
/** Somebody else was faster than whoever wanted to send it for review. */
export const movedText = (status: RunStatus) => `Someone else has already moved this run. It is now: ${STATUS_LABEL[status]}.`;
/** A window is closed when its step is over. That can also be the own step, whose answer got lost. */
export const closedText = (status: RunStatus) => `The run moved on while the window was open. It is now: ${STATUS_LABEL[status]}.`;

export const isDone = ({ status }: Pick<ListedRun, 'status'>) => status === 'APPROVED' || status === 'PAID';
/** What the server offers this person. `mayChange`: false once the plan has ended, when it refuses every step. */
export const offers = ({ actions }: Pick<PayrollRun, 'actions'>, action: RunAction) => actions?.includes(action) ?? false;
export const may = (run: Pick<PayrollRun, 'actions'>, action: RunAction, mayChange: boolean) => mayChange && offers(run, action);

/** `isOff`: the new payroll is switched off at the moment. What was typed is closed then, but people have to be paid all the same. */
export const partsOf = (run: Pick<FullRun, 'status'>, isOff: boolean): RunPart[] => [
  ...(isOff ? [] : ['Inputs' as const]), ...(!isOff && !isDone(run) ? ['Check' as const] : []), 'Payslips', ...(isDone(run) ? ['Payments' as const] : []),
];
/** The part in the address, or the one to begin with. Whoever has to say yes starts with what to read before it. */
export function partToShow(run: Pick<FullRun, 'status' | 'actions'>, asked: RunPart | undefined, isOff: boolean): RunPart {
  const start: RunPart = run.status === 'REVIEW' && offers(run, 'approve') ? 'Check' : isDone(run) ? 'Payments' : 'Inputs';
  const parts = partsOf(run, isOff);
  return [asked, start].find((part): part is RunPart => part !== undefined && parts.includes(part)) ?? 'Payslips';
}
/** The draft has no payslips yet, or they are out of date: it has to be calculated before anything else. */
export const hasToCalculate = (run: PayrollRun, mayChange: boolean): boolean => may(run, 'generate', mayChange) && (!run.payslips?.length || run.outOfDate === true);
/** Only the draft of a leaver or an extra run. Their own last pay is for the Owner; an extra run with them among others is not. */
export const mayDelete = ({ type, status, people: inIt = [] }: Pick<FullRun, 'type' | 'status' | 'people'>, { mayChange, isOwn }: { mayChange: boolean; isOwn: (employeeId: string) => boolean }): boolean =>
  mayChange && isOtherRun({ type }) && status === 'DRAFT' && !(type === 'LEAVER' && inIt.some(({ id }) => isOwn(id)));

/** When the pay is due, and of a last pay for which day it is. An extra run is due on no day. */
export function dueText({ type, lastDay, payDue, paid, status }: Pick<FullRun, 'type' | 'lastDay' | 'payDue' | 'paid' | 'status'>, today: string = companyToday()): string | null {
  const due = payDue && !isNobodyLeft({ paid }) ? `${isLateRun({ payDue, paid, status }, today) ? 'Late. ' : ''}Pay by ${longDayText(payDue)}` : null;
  return type === 'LEAVER' && lastDay ? [`Last working day ${longDate(lastDay)}.`, ...(due ? [`${due}.`] : [])].join(' ') : due;
}

/** Something that stands over a run. `plain`: what was written by somebody, or what is only worth knowing. */
export type RunNotice = { tone: 'info' | 'warning' | 'success' | 'plain'; title: string; message?: string; /** `to`: an address of the website. */ action?: { label: string; to: string } };

const sentBack = ({ returnReason, returnedAt }: Pick<PayrollRun, 'returnReason' | 'returnedAt'>): RunNotice[] =>
  (returnReason ? [{ tone: 'plain', title: `Sent back to draft${returnedAt ? ` on ${formatDate(dayOf(returnedAt))}` : ''}`, message: returnReason }] : []);

/** Where a run of the payroll of before stands. What has to be done about it is the button at the foot of the page. */
export function oldRunNotices(run: OldRun): RunNotice[] {
  const { status, outOfDate, paymentDate, paymentReference } = run;
  const notices: RunNotice[] = [];
  if (outOfDate && status === 'DRAFT') notices.push({ tone: 'warning', title: 'Staff or pay changed after these payslips were built.', message: 'Build the payslips again before you send the run for review.' });
  else if (outOfDate) notices.push({ tone: 'warning', title: 'Staff or pay changed after this run was sent for review.', message: 'The payslips below do not have these changes. To include them, send the run back to draft and build the payslips again.' });
  switch (status) {
    case 'DRAFT': return [...notices, ...sentBack(run)];
    case 'REVIEW': return [...notices, offers(run, 'return')
      ? { tone: 'info', title: 'Waiting for approval', message: `The numbers are fixed. To change something, send the run back to draft.${offers(run, 'approve') ? '' : ' Only the Owner can approve it.'}` }
      : { tone: 'plain', title: 'Waiting for approval', message: 'You can see this run. The Owner approves it.' }];
    case 'APPROVED': return [{ tone: 'success', title: 'Approved', message: 'The payslips are fixed. Pay the staff from your bank, then record the payment here.' }];
    case 'PAID': return paymentReference ? [{ tone: 'success', title: `Paid${paymentDate ? ` on ${formatDate(paymentDate.slice(0, 10))}` : ''}`, message: `Bank reference: ${paymentReference}` }] : [];
  }
}

/** Where a run of the new payroll stands. `changes`: this person may change payroll, whatever the run allows now. */
export function fullRunNotices(run: FullRun, { isOff, mayChange }: { isOff: boolean; mayChange: boolean }): RunNotice[] {
  const { status, ownerOnly, outOfDate, paymentDate, paymentReference, cannotApprove } = run;
  const done = isDone(run);
  const notices: RunNotice[] = [];
  if (ownerOnly) notices.push({ tone: 'plain', title: 'Only you see this run. For everybody else it does not exist.' });
  if (isOff) notices.push({ tone: 'warning', title: `The new payroll is switched off for your company at the moment${done ? '. The people of this run can still be paid.' : ', so this run waits.'}` });
  if (status === 'PAID') notices.push({ tone: 'success', title: `Paid${paymentDate ? `, the last one on ${formatDate(paymentDate.slice(0, 10))}` : ''}`, ...(paymentReference ? { message: `Reference: ${paymentReference}` } : {}) });
  if (status === 'APPROVED') notices.push({ tone: 'success', title: 'Approved', message: 'The payslips are fixed. Only the Owner can send the run back to draft, and only until somebody is paid.' });
  if (isOff || done) return notices;
  if (status === 'REVIEW') {
    if (!offers(run, 'approve')) notices.push({ tone: 'info', title: 'Waiting for approval', ...(cannotApprove ? { message: cannotApprove } : {}) });
    if (outOfDate) notices.push({ tone: 'warning', title: 'Something changed since this run was sent for review.', message: 'The numbers below do not have it. To take it in, send the run back and calculate again.' });
    return notices;
  }
  notices.push(...sentBack(run));
  // The one thing that keeps somebody with the right to it from calculating a draft.
  if (mayChange && !offers(run, 'generate')) notices.push({ tone: 'warning', title: 'Nobody has chosen yet where the days of a month come from.', message: 'Choose it on Pay setup first.', action: { label: 'Open Pay setup', to: paySetupPath() } });
  if (outOfDate) notices.push({ tone: 'warning', title: 'Something changed since this was calculated.', message: 'The payslips and totals below do not have it yet.' });
  return notices;
}

/** In place of the payslips of a run that has none. */
export function noPayslips(run: PayrollRun, mayChange: boolean): { title: string; message: string } {
  const message = !may(run, 'generate', mayChange) ? 'There is nothing to show for this month.' : isFullRun(run) ? 'Type what the month brought, then calculate.' : 'Build them from pay structures.';
  return { title: 'No payslips yet', message };
}

// Who is not in it.

const REASON_LABEL: Record<NotCalculated['reason'], string> = {
  NO_PAY_LINES: 'no pay is set',
  // About the pay, not the person: an amount keeps the pay basis it was typed with.
  HOURLY: 'pay is per hour for some or all of this month, and hours are not recorded yet',
  LEFT_WITHOUT_LAST_DAY: 'has left, but no last working day is set',
  LAST_DAY_IN_PAST: 'still active, but the last working day is in the past',
};
export const reasonText = ({ reason }: Pick<NotCalculated, 'reason'>) => REASON_LABEL[reason] ?? 'not calculated';
/** Where the pay of somebody is set in a company with the payroll of before. */
const payLinesPath = (employeeId: string, month: string) => `/hr/payroll/structures?employee=${encodeURIComponent(employeeId)}&month=${month}`;

/** Somebody in a list under a run: who, why, and the page where it is put right. `to` left out: that page is not for this person. */
export type NamedRow = { id: string; title: string; text: string; to?: string };
/** Why some get no payslip or too little. Nothing is said about days without pay while the payslips are out of date: they are worked out from the pay of now. */
export function leftOut(run: PayrollRun): { notCalculated: NamedRow[]; payGaps: NamedRow[] } {
  const { month, payGaps = [], outOfDate } = run;
  const isFull = isFullRun(run);
  return {
    notCalculated: isFullRun(run)
      ? (run.notCalculated ?? []).map(({ employeeId, name, employeeCode, text, link }) => ({ id: employeeId, title: name, text: `${employeeCode}: ${text}`, to: link }))
      : (run.notCalculated ?? []).map(({ employeeId, name, employeeCode, reason }) => ({
        id: employeeId, title: name, text: `${employeeCode}: ${reasonText({ reason })}`, to: reason === 'NO_PAY_LINES' || reason === 'HOURLY' ? payLinesPath(employeeId, month) : employeePath(employeeId),
      })),
    payGaps: (outOfDate ? [] : payGaps).map(({ employeeId, name, employeeCode, unpaidDays }) => ({
      id: employeeId, title: name, text: `${employeeCode}: ${unpaidDays} ${unpaidDays === 1 ? 'day' : 'days'} without pay`, to: isFull ? employeePath(employeeId, 'salary') : payLinesPath(employeeId, month),
    })),
  };
}
/** The server says which decisions are open for somebody; more than one person, and there is a page for all of them. */
export const canDecideForAll = ({ notCalculated }: Pick<FullRun, 'notCalculated'>) => (notCalculated ?? []).filter(({ reason }) => reason === 'NOT_DECIDED' || reason === 'PT_NOT_DECIDED').length > 1;
/** The head over the people whose pay the Owner has hidden, for the Owner. */
export const hiddenTitle = (count: number, isFull: boolean) =>
  (isFull ? `${people(count)} whose pay you hid ${count === 1 ? 'is' : 'are'} not in this run` : `${people(count)} of this month, whose pay you hid, ${count === 1 ? 'is' : 'are'} not in this run`);

// Its payslips.

type Slip = { id: string; employeeId: string; month?: string };
const isSeveral = (slips: readonly Slip[], { employeeId }: Slip) => slips.filter((one) => one.employeeId === employeeId).length > 1;
/** What the address names: the person, unless they have several in the run. */
export const slipInAddress = (slips: readonly Slip[], slip: Slip) => (isSeveral(slips, slip) ? slip.id : slip.employeeId);
/** Of somebody with several, without one of them in the address, that of the month of the run. */
export function slipOf<T extends Slip>(slips: readonly T[], asked: string | undefined, ofRun: string): T | undefined {
  const ofPerson = slips.filter(({ employeeId }) => employeeId === asked);
  return slips.find(({ id }) => id === asked) ?? ofPerson.find(({ month }) => month === ofRun) ?? ofPerson[0];
}
/** The ways to what one person gets in a run: to each payslip by its month, where there is more than one. */
export function slipLinks(run: Pick<FullRun, 'id' | 'month' | 'type' | 'ownerOnly'> & { payslips: readonly Slip[] }, employeeId: string): { label: string; to: string }[] {
  const ofPerson = run.payslips.filter((slip) => slip.employeeId === employeeId);
  if (ofPerson.length < 2) return [{ label: 'Open the payslip', to: payslipPath(run, employeeId) }];
  return ofPerson.map(({ id, month }) => ({ label: `Open the payslip of ${formatMonth(month ?? run.month)}`, to: payslipPath(run, id) }));
}
/** Said where somebody has more than one payslip, or one of another month than the run. */
export const slipMonth = (slips: readonly Slip[], slip: Slip, ofRun: string): string | null => (slip.month && (slip.month !== ofRun || isSeveral(slips, slip)) ? formatMonth(slip.month) : null);

/** By name. `noted`: only those with something to look at. */
export function slipsToShow(slips: readonly FullPayslip[], { search, noted }: { search: string; noted: boolean }): FullPayslip[] {
  const wanted = search.trim().toLowerCase();
  return slips
    .filter(({ employee: { name, employeeCode }, notes = [] }) => `${name} ${employeeCode}`.toLowerCase().includes(wanted) && (!noted || notes.length > 0))
    .sort((a, b) => a.employee.name.localeCompare(b.employee.name) || a.employee.employeeCode.localeCompare(b.employee.employeeCode) || (a.month ?? '').localeCompare(b.month ?? ''));
}
/** In place of a payslip that is not there. Of somebody whose pay is hidden it says no more than that there is nothing to show. */
export const noSlipText = (run: PayrollRun, isOwner: boolean) => (isOwner || (isFullRun(run) && run.netTotal !== null) ? 'This person has no payslip in this run.' : 'There is no payslip to show here.');
