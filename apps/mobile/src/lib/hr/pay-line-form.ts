import { paise } from '@/lib/hr/amounts';
import type { HrRequest } from '@/lib/hr/answer-request';
import { addDays, formatDate, formatMonth } from '@/lib/hr/dates';
import { dayPart } from '@/lib/hr/employee-form';
import type { PayLine, StructureLine } from '@/lib/hr/employee-pay-types';
import type { Fact } from '@/lib/hr/employee-record';
import { inOneLine } from '@/lib/hr/job-text';
import { amountOf } from '@/lib/hr/money-field';
import type { PayPart } from '@/lib/hr/pay-types';
import { percentText, rupees } from '@/lib/hr/payroll-format';

/**
 * What the pay lines of a person say, and setting and ending one. The website's salary/SalaryTab and SetPayDialog for the new payroll,
 * StructuresPage for the one of before, and EndPayLineDialog for both.
 */

/** The server takes no day before this one for pay, and no percentage above this. */
export const FIRST_PAY_DAY = '2000-01-01';
const MOST_PERCENT = 1000;

export const PAY_WORDS = {
  monthly: 'Paid per month.',
  hourly: 'Paid per hour.',
  earningPerHour: 'Paid per hour now, so an earning set here is per hour',
  amountPerHour: 'Paid per hour now, so an amount set here is per hour',
  noHours: 'Payroll cannot calculate it yet, because hours are not recorded. To set a monthly amount, first change the pay basis on the employee record.',
  own: 'This is your own pay. Only the Owner can change it.',
  ownLines: 'These are your own pay lines. Only the Owner can change them.',
  noLines: 'No pay lines yet',
  fromHelp: 'The first day it is paid. An older amount of the same part stops the day before.',
  reasonHelp: 'Everybody who sees pay can read it.',
  notConfirmed: 'The server did not confirm the last day. Close this window and check the pay line before you try again.',
  mistakeDone: 'Pay line removed; it is never paid',
};
/** Said when the line has gone while nobody knew whether it was ended. */
export const LINE_GONE = 'This pay line is not there any more.';
export const noPayslipText = (name: string) => `${name} gets no payslip without them.`;

export const dayBefore = (day: string): string => addDays(dayPart(day), -1);

export const wholeMonthText = ({ pay, wages, hours }: { pay: string; wages: string | null; hours: number | null }) =>
  `A full month${hours !== null ? ` of ${hours} hours` : ''}: ${rupees(pay)}.${wages !== null ? ` ${rupees(wages)} of it count for PF and ESI.` : ''}`;
export const noKindText = (parts: readonly string[]) => `${inOneLine(parts)} ${parts.length === 1 ? 'has' : 'have'} no kind yet, so nobody can say what counts.`;

/** What a line of the payroll of before pays. That of the new one is `payText` (lib/hr/salary-text). */
export const oldPayText = ({ unit, amount, payType, component }: StructureLine) =>
  unit === 'PERCENT' ? percentText(amount, component.percentOf?.name) : `${rupees(amount)}${payType === 'HOURLY' ? ' per hour' : ''}`;
/** A line before it is opened: nobody may take a deduction for pay. `pays`: what it pays, in words. */
export const foldedText = ({ component }: StructureLine, pays: string) => (component.type === 'DEDUCTION' ? `Deduction, ${pays}` : pays);
/** Everything else about a line, under the names of the website's columns. Only the new payroll keeps who entered it and why. */
export const lineFacts = ({ component, effectiveFrom, effectiveTo, reason, by }: StructureLine & Partial<Pick<PayLine, 'reason' | 'by'>>): Fact[] => [
  ['Code', component.code],
  ['Type', component.type === 'EARNING' ? 'Earning' : 'Deduction'],
  ['From', formatDate(dayPart(effectiveFrom))],
  ['Last day', effectiveTo ? formatDate(dayPart(effectiveTo)) : 'No end'],
  ...(reason ? [['Reason', reason] satisfies Fact] : []),
  ...(by ? [['Entered by', by] satisfies Fact] : []),
];
/** A percentage is from the new payroll, and is ended there. What has ended has no button any more. */
export const mayEnd = ({ state, unit }: StructureLine, hasNew: boolean) => state !== 'ENDED' && (hasNew || unit !== 'PERCENT');

/**
 * Pay is counted by day, so the first amount of a part starts with the month (or the joining day), not today: otherwise pay that is typed
 * late in the month would cover only the days that are left. An amount that is only planned is suggested to be replaced from its own first
 * day. '' while it cannot be known yet. `runMonth`: of a run that led here, because that is the month the missing pay is for.
 */
export function suggestedFrom(componentId: string, lines: readonly StructureLine[] | undefined, { joiningDay, runMonth, today }: { joiningDay: string | null; runMonth: string | null; today: string }): string {
  if (!componentId || !lines) return '';
  const ofPart = lines.filter((line) => line.componentId === componentId);
  // The server sends them oldest first.
  if (ofPart.length > 0) return ofPart.every(({ state }) => state === 'UPCOMING') ? dayPart(ofPart[0].effectiveFrom) : today;
  const monthStart = `${runMonth ?? today.slice(0, 7)}-01`;
  return joiningDay && joiningDay > monthStart ? joiningDay : monthStart;
}

/** `from`: '' while the suggested day counts. `isPercent`: what the amount was typed as, so that 40 for a percentage never becomes 40 rupees when the day changes. */
export type SetPayForm = { componentId: string; from: string; amount: string; isPercent: boolean; reason: string };
export const NO_PAY_TYPED: SetPayForm = { componentId: '', from: '', amount: '', isPercent: false, reason: '' };

/** What the form stands on: the parts and lines that are loaded, and the person. `hasNew`: the company has the new payroll, switched on. */
export type PayAbout = {
  hasNew: boolean;
  parts: readonly PayPart[] | undefined;
  lines: readonly StructureLine[] | undefined;
  payType: 'MONTHLY' | 'HOURLY';
  firstMonth: string | null;
  joiningDay: string | null;
  runMonth: string | null;
  today: string;
};
/** What the form comes to: the part and the day decide whether it is an amount or a percentage, as on the server. */
export type PayAsked = { part: PayPart | undefined; from: string; /** The part that it is a percentage of, by name. */ base: string | null; isPercent: boolean; amount: string; label: string; hint: string | undefined };

export function payAsked(form: SetPayForm, { hasNew, parts, lines, payType, firstMonth, joiningDay, runMonth, today }: PayAbout): PayAsked {
  const part = parts?.find(({ id }) => id === form.componentId);
  const from = form.from || suggestedFrom(form.componentId, lines, { joiningDay, runMonth, today });
  const base = hasNew && part?.calc === 'PERCENT' ? parts?.find(({ id }) => id === part.percentOfId)?.name ?? 'another part' : null;
  const isPercent = base !== null && firstMonth !== null && from >= `${firstMonth}-01`;
  // The new payroll takes every deduction per month.
  const isPerHour = payType === 'HOURLY' && !(hasNew && part?.type === 'DEDUCTION');
  return {
    part, from, base, isPercent,
    amount: form.isPercent === isPercent ? form.amount : '',
    label: isPercent ? `Percentage of ${base}` : isPerHour ? 'Amount per hour' : 'Amount per month',
    hint: base === null || isPercent ? undefined
      : firstMonth ? `From ${formatMonth(firstMonth)} on it is a percentage of ${base}.` : `The percentage of ${base} counts only in the new payroll. Until it starts, type an amount.`,
  };
}

/** The website says the same things in other words for each payroll. */
const SAY = {
  NEW: { part: 'Choose a part.', from: 'Choose the first day it is paid.', amount: 'Type the amount.', deduction: 'A deduction must be more than 0.' },
  OLD: { part: 'Pick a component', from: 'Choose the first day it is paid', amount: 'Type the amount', deduction: 'A deduction must be more than 0' },
};
export const payFormWords = (hasNew: boolean) => SAY[hasNew ? 'NEW' : 'OLD'];
export const WRONG_PERCENT = 'Type a percentage from 0.01 to 1,000.';
export const WHY_PAY_CHANGES = 'Write why the pay changes.';

function amountWrong({ part, isPercent, amount }: PayAsked, hasNew: boolean): string | undefined {
  const value = amountOf(amount);
  if (isPercent) return value !== null && value > 0 && value <= MOST_PERCENT ? undefined : WRONG_PERCENT;
  if (value === null) return payFormWords(hasNew).amount;
  return value === 0 && part?.type === 'DEDUCTION' ? payFormWords(hasNew).deduction : undefined;
}

/** What is wrong before anything is sent, by field. */
export function setPayProblems(asked: PayAsked, reason: string, hasNew: boolean): Record<string, string> {
  const { part, from } = asked;
  const wrong = amountWrong(asked, hasNew);
  return {
    ...(part ? {} : { componentId: payFormWords(hasNew).part }),
    ...(from ? {} : { from: payFormWords(hasNew).from }),
    ...(wrong ? { amount: wrong } : {}),
    ...(hasNew && !reason.trim() ? { reason: WHY_PAY_CHANGES } : {}),
  };
}

export type SentPay = { componentId: string; amount: number; effectiveFrom: string; unit?: 'AMOUNT' | 'PERCENT'; reason?: string };
/** This one address takes a number. `unit` and `reason` go with the new payroll only: without it the server refuses them. */
export const sentPay = ({ part, from, isPercent, amount }: PayAsked, reason: string, hasNew: boolean): SentPay => ({
  componentId: part?.id ?? '', amount: amountOf(amount) ?? 0, effectiveFrom: from, ...(hasNew ? { unit: isPercent ? 'PERCENT' as const : 'AMOUNT' as const, reason: reason.trim() } : {}),
});
export const setPayRequest = (employeeId: string, sent: SentPay): HrRequest => ({ path: `/payroll/employees/${encodeURIComponent(employeeId)}/structure`, body: sent });

/**
 * The line of what was sent, where no answer came back: one that was not there before. `known`: the lines from before it was sent. Pay has
 * no version and no key, so this is looked at before it is sent again.
 */
export const lineOf = <T extends StructureLine>(now: readonly T[], known: readonly StructureLine[], { componentId, amount, effectiveFrom, unit = 'AMOUNT' }: SentPay): T | undefined =>
  now.find((line) => !known.some(({ id }) => id === line.id) && line.componentId === componentId && (line.unit ?? 'AMOUNT') === unit && paise(line.amount) === paise(amount) && dayPart(line.effectiveFrom) === effectiveFrom);

/** Said when something else stands in the window by then. With another day or another part both would count. */
export const EARLIER_SAVED = 'What you sent before was saved after all, so nothing was sent now. Close this window to see it.';
/** Which of everything that was sent from a window is saved by now: the line of `sent`, another one of the tries, or null for none. */
export function savedOf<T extends StructureLine>(now: readonly T[], known: readonly StructureLine[], tries: readonly SentPay[], sent: SentPay): T | 'ANOTHER' | null {
  const isSame = (one: SentPay) => JSON.stringify(one) === JSON.stringify(sent);
  if (tries.some((one) => !isSame(one) && lineOf(now, known, one))) return 'ANOTHER';
  return lineOf(now, known, sent) ?? null;
}

/** Said once it is saved, also why the line has a last day already. */
export function setPayDone(saved: Pick<StructureLine, 'effectiveTo' | 'payType'>, { part, from }: PayAsked, { hasNew, firstMonth, payType }: Pick<PayAbout, 'hasNew' | 'firstMonth' | 'payType'>): string {
  const last = saved.effectiveTo ? dayPart(saved.effectiveTo) : null;
  const to = last ? ` to ${formatDate(last)}` : '';
  const name = part?.name ?? '';
  if (hasNew) {
    const isLastBefore = part?.kind === 'OLD_STATUTORY' && firstMonth !== null && last === dayBefore(`${firstMonth}-01`);
    return `${name} set from ${formatDate(from)}${to && `${to}, ${isLastBefore ? 'the last day before the new payroll' : 'when the next amount follows'}`}`;
  }
  // The pay basis can have changed since the page was opened.
  const how = saved.payType === payType ? '' : saved.payType === 'HOURLY' ? ' per hour' : ' per month';
  return `${name} set${how} from ${formatDate(from)}${to && `${to}${part?.kind === 'OLD_STATUTORY' ? '' : ', when the next amount follows'}`}`;
}

export type EndPayForm = { why: 'stop' | 'mistake'; lastDay: string; reason: string };
export const START_ENDING: EndPayForm = { why: 'stop', lastDay: '', reason: '' };
export const WHY_ENDED: { value: EndPayForm['why']; title: string; body?: string }[] = [
  { value: 'stop', title: 'Stop paying it after a last day' },
  { value: 'mistake', title: 'Typed by mistake, never pay it', body: 'The amount it replaced, if any, is paid again.' },
];

export function endPayProblems({ why, lastDay, reason }: EndPayForm, line: StructureLine, hasNew: boolean): Record<string, string> {
  const from = dayPart(line.effectiveFrom);
  const to = line.effectiveTo ? dayPart(line.effectiveTo) : null;
  const wrong = why === 'mistake' ? undefined
    : !lastDay ? 'Choose the last day it is paid'
      : lastDay < from ? `It starts on ${formatDate(from)}. If it should never be paid, choose "Typed by mistake".`
        : to && lastDay > to ? `It already ends on ${formatDate(to)}` : undefined;
  return { ...(wrong ? { lastDay: wrong } : {}), ...(hasNew && !reason.trim() ? { reason: WHY_PAY_CHANGES } : {}) };
}

/** A last day before the line starts is how the server is told that it never counts. With the new payroll there is a reason, which goes in the body. */
export function endPayRequest({ id, effectiveFrom }: StructureLine, { why, lastDay, reason }: EndPayForm, hasNew: boolean): HrRequest {
  const last = why === 'mistake' ? dayBefore(effectiveFrom) : lastDay;
  const path = `/payroll/structure/${encodeURIComponent(id)}`;
  return hasNew ? { path: `${path}/end`, body: { lastDay: last, reason: reason.trim() } } : { method: 'DELETE', path, params: { lastDay: last } };
}
export const endPayDone = ({ why, lastDay }: EndPayForm) => (why === 'mistake' ? PAY_WORDS.mistakeDone : `Pay line ends on ${formatDate(lastDay)}`);

/** After a lost answer: whether the line ends as it was asked for by now, or is not there any more. */
export function endedSince(now: readonly StructureLine[], opened: StructureLine, { why, lastDay }: EndPayForm): 'ENDS' | 'GONE' | null {
  const line = now.find(({ id }) => id === opened.id);
  if (!line) return 'GONE';
  return why === 'stop' && line.effectiveTo !== opened.effectiveTo && line.effectiveTo !== null && dayPart(line.effectiveTo) === lastDay ? 'ENDS' : null;
}

/** "Asha Rao: ₹18,000 from 1 Jan 2027 to 31 Mar 2027" */
export const endingText = (name: string, line: StructureLine & { percentOf?: string | null }): string => {
  const amount = line.unit === 'PERCENT' ? percentText(line.amount, line.percentOf ?? line.component.percentOf?.name) : rupees(line.amount);
  return `${name}: ${amount} from ${formatDate(dayPart(line.effectiveFrom))}${line.effectiveTo ? ` to ${formatDate(dayPart(line.effectiveTo))}` : ''}`;
};
