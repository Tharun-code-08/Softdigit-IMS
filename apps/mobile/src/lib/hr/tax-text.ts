import { paise } from '@/lib/hr/amounts';
import type { HrRequest } from '@/lib/hr/answer-request';
import { formatDate, formatMonth } from '@/lib/hr/dates';
import type { HalfYearTax } from '@/lib/hr/employee-pay-types';
import { dayOf } from '@/lib/hr/job-text';
import { rupees } from '@/lib/hr/payroll-format';
import { halfYearOf } from '@/lib/hr/salary-text';

/** Professional tax of a person for a half-year, and choosing another amount or a later month. The website's salary/TaxCard and TaxDialog. */

export const TAX_WORDS = {
  title: 'Professional tax',
  free: 'Free from professional tax.',
  nothing: 'Nothing to decide.',
  ownerOnly: 'Only the Owner decides this.',
  confirmed: 'Professional tax confirmed',
  decided: 'Professional tax decided',
  takenBack: 'The choice is taken back',
  later: 'Take it later',
  takeBack: 'Take the choice back',
  onTime: 'The company has to pay the place on time, also when it has not taken the tax yet.',
  rest: 'HR and the Accountant can work out from the rest what your own run took.',
  tick: 'Set the tick first.',
  chooseAmount: 'Choose an amount.',
  writeWhy: 'Write why.',
};

export function taxTitle({ halfYear, amount, proposal, settled }: Pick<HalfYearTax, 'halfYear' | 'amount' | 'proposal' | 'settled'>): string {
  const name = halfYearOf(halfYear);
  if (amount !== null) return `${name}: ${rupees(amount)}`;
  if (settled) return name;
  return `${name}: ${proposal === null ? 'please decide' : `${rupees(proposal)} is proposed`}`;
}

/** Whether the tax still waits for the later month that somebody chose. One that is over moves nothing any more. */
const isMoved = ({ notBefore, laterMonths }: HalfYearTax) => notBefore !== null && laterMonths.includes(notBefore);
const takenSoFar = ({ taken, ownTook }: HalfYearTax) => ({ all: paise(taken ?? 0), own: paise(ownTook ?? 0) });

/** Of a half-year that only the Owner decides about, while no pay takes more of it by itself. */
function settledText(amount: number | null, taken: string): string {
  const rest = amount === null ? null : paise(amount) - paise(taken);
  if (rest !== null && rest <= 0) return `Taken: ${rupees(taken)}.`;
  return `Taken: ${rupees(taken)}. ${rest === null ? 'More' : `The rest of ${rupees(rest / 100)}`} is taken only when you choose the amount.`;
}

/** What was taken so far, and when the rest comes. The server says with which pay. */
export function takenText(of: HalfYearTax, today: string): string {
  const { amount, taken, takenWith, notBefore, settled, chosen } = of;
  if (settled && !chosen && takenWith === null && taken !== null) return settledText(amount, taken);
  const moved = isMoved(of) && notBefore ? `Moved to ${formatMonth(notBefore)}.` : '';
  if (amount === null || taken === null) return moved;
  if (amount === 0) return '';
  const rest = () => {
    if (paise(amount) <= paise(taken)) return '';
    if (moved) return moved;
    if (takenWith) return `It comes with the pay of ${formatMonth(takenWith)}.`;
    return notBefore && notBefore > today.slice(0, 7) ? `Moved to ${formatMonth(notBefore)}, after the last pay.` : 'Nothing more is taken.';
  };
  return [`Taken: ${rupees(taken)}.`, rest()].filter(Boolean).join(' ');
}

export const decidedText = ({ by, at, outdated }: HalfYearTax): string | null =>
  by && at ? `${outdated !== null ? 'Decided before, for another amount, by' : 'Decided by'} ${by} on ${formatDate(dayOf(at))}` : null;

/** Of a page where something is missing first. */
export const taxLinkText = (link: string) => (link.startsWith('/hr/payroll/setup') ? 'Open Pay setup' : link.startsWith('/hr/payroll/runs') ? 'Open the run' : 'Open opening totals');

/** For a rest that goes on what the Owner's own run took the window has something to read first. */
const isRestProposed = (of: HalfYearTax) => of.proposal !== null && takenSoFar(of).own > 0 && paise(of.proposal) > takenSoFar(of).all;

/** What whoever decides can do with a half-year: the buttons of the website, with its words. */
export function taxSteps(of: HalfYearTax): { confirm: string | null; choose: string | null; canWait: boolean; canTakeBack: boolean } {
  const { open, settled, amounts, chosen, proposal, amount, takenWith, laterMonths, canTakeBack } = of;
  // Without amounts of the place there is nothing to choose from.
  if (open === 'PLACE') return { confirm: null, choose: null, canWait: false, canTakeBack: false };
  // In a town the rule gives the amount, and nobody chooses one. For a rest that is taken by no rule the Owner does.
  const canChoose = (settled === true && amounts.length > 0) || open === 'CONFIRM' || open === 'JOINED_LATER' || open === 'NO_INCOME' || chosen || proposal !== null;
  const isRest = isRestProposed(of);
  return {
    confirm: open === 'CONFIRM' && proposal !== null && !isRest ? `Confirm ${rupees(proposal)}` : null,
    choose: canChoose ? (amount === null && (proposal === null || isRest) ? 'Choose the amount' : 'Choose another amount') : null,
    canWait: amount !== null && takenWith !== null && laterMonths.length > 0,
    canTakeBack,
  };
}

const pathOf = (employeeId: string) => `/payroll/employees/${encodeURIComponent(employeeId)}/pt`;
/** `month`: the one that the page is about before the start, or ''. */
type Sending = { employeeId: string; version: number; month: string };
/** A yes to what is proposed. The later month that somebody chose stays, with its reason. */
export const confirmTaxRequest = (of: HalfYearTax, { employeeId, version, month }: Sending): HrRequest => ({
  path: pathOf(employeeId),
  body: { halfYear: of.halfYear, amount: of.proposal, notBefore: isMoved(of) ? of.notBefore : null, reason: isMoved(of) ? of.reason : null, version, ...(month ? { month } : {}) },
});
/** With neither an amount nor a month the choice goes. */
export const takeBackTaxRequest = ({ halfYear }: HalfYearTax, { employeeId, version, month }: Sending): HrRequest =>
  ({ path: pathOf(employeeId), body: { halfYear, amount: null, notBefore: null, reason: null, version, ...(month ? { month } : {}) } });

/** With which pay the tax comes after the yes, for its window. Null: the server names none. */
export const confirmTaxText = (of: HalfYearTax): string | null =>
  isMoved(of) && of.notBefore ? `Moved to ${formatMonth(of.notBefore)}.` : of.takenWith ? `It comes with the pay of ${formatMonth(of.takenWith)}.` : null;

type Option = { value: string; label: string };
/** Each amount of the place once, with the highest income that all its bands have. */
function amountOptions(amounts: HalfYearTax['amounts']): Option[] {
  const options = amounts.filter(({ amount }, at) => amounts[at + 1]?.amount !== amount).map(({ upTo, amount }) => {
    const below = amounts[amounts.findIndex((one) => one.amount === amount) - 1]?.upTo;
    const income = upTo !== null ? `Up to ${rupees(upTo)} in half a year` : below ? `More than ${rupees(below)} in half a year` : 'Any income';
    return { value: String(amount), label: `${income}: ${rupees(amount)}` };
  });
  return amounts.some(({ amount }) => amount === 0) ? options : [{ value: '0', label: `Nothing: ${rupees(0)}` }, ...options];
}
/** Of a half-year that only the Owner decides about: what was taken ends it, also when the place has other amounts since. */
function takenOption({ settled, taken, amounts }: HalfYearTax): Option[] {
  const amount = Number(taken ?? 0);
  return settled && amount > 0 && Number.isInteger(amount) && !amounts.some((one) => one.amount === amount) ? [{ value: String(amount), label: `What was taken: ${rupees(amount)}` }] : [];
}
export const taxAmounts = (of: HalfYearTax): Option[] => [...takenOption(of), ...amountOptions(of.amounts)];

const WHEN_DUE = 'due';
export const laterOptions = ({ dueWith, laterMonths }: HalfYearTax): Option[] =>
  [{ value: WHEN_DUE, label: dueWith ? `When it is due: ${formatMonth(dueWith)}` : 'When it is due' }, ...laterMonths.map((value) => ({ value, label: formatMonth(value) }))];

/** What the window opens for: another amount, or a later month. */
export type TaxOpenFor = 'amount' | 'month';
/** `amount`: '' while there is none to send. `later`: 'due', or a month. */
export type TaxForm = { amount: string; later: string; reason: string; hasRead: boolean };
export function taxFormOf(of: HalfYearTax, openFor: TaxOpenFor): TaxForm {
  const { amount, proposal, chosen, laterMonths, notBefore } = of;
  const moved = isMoved(of) ? notBefore : null;
  return {
    // Moving keeps the amount that somebody chose. One that the rule gives is not sent.
    amount: openFor === 'amount' ? String(amount ?? proposal ?? '') : chosen && amount !== null ? String(amount) : '',
    later: moved ?? (openFor === 'amount' ? WHEN_DUE : laterMonths[0] ?? WHEN_DUE),
    reason: '', hasRead: false,
  };
}

export const isLater = ({ later }: TaxForm) => later !== WHEN_DUE;
/** Everybody who reads pay knows the amounts of the place, and a rest is one of them less what was taken: then the Owner has to have read what that tells. */
export const asksAboutRest = (of: HalfYearTax, { amount }: TaxForm) => takenSoFar(of).own > 0 && paise(amount) > takenSoFar(of).all;
const isProposal = ({ proposal }: HalfYearTax, form: TaxForm) => proposal !== null && form.amount === String(proposal) && !isLater(form);

export const taxProblems = (of: HalfYearTax, form: TaxForm, openFor: TaxOpenFor): Record<string, string> => ({
  ...(openFor === 'amount' && form.amount === '' ? { amount: TAX_WORDS.chooseAmount } : {}),
  ...(!isProposal(of, form) && !form.reason.trim() ? { reason: TAX_WORDS.writeWhy } : {}),
  ...(asksAboutRest(of, form) && !form.hasRead ? { hasRead: TAX_WORDS.tick } : {}),
});
export const taxRequest = (of: HalfYearTax, form: TaxForm, { employeeId, version, month }: Sending): HrRequest => ({
  path: pathOf(employeeId),
  body: {
    halfYear: of.halfYear, amount: form.amount === '' ? null : Number(form.amount), notBefore: isLater(form) ? form.later : null, reason: form.reason.trim() || null, version,
    ...(asksAboutRest(of, form) || form.hasRead ? { confirmsRest: true } : {}), ...(month ? { month } : {}),
  },
});
export const taxReasonHelp = ({ proposal, settled }: HalfYearTax, openFor: TaxOpenFor) =>
  `${proposal !== null && openFor === 'amount' ? 'Not needed for what is proposed. ' : ''}${settled ? 'Only the Owner' : 'Only the Owner and HR'} can read it.`;
