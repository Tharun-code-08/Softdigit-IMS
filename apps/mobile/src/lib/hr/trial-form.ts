import { describeError, refusalDetails } from '@/lib/errors';
import { paise } from '@/lib/hr/amounts';
import type { HrRequest } from '@/lib/hr/answer-request';
import { addMonths } from '@/lib/hr/dates';
import { numberText } from '@/lib/hr/input-text';
import { NUMBER_KINDS, type NumberKind } from '@/lib/hr/input-types';
import { netChangeText } from '@/lib/hr/line-text';
import { firstMonths } from '@/lib/hr/pay-setup-text';
import type { PartType } from '@/lib/hr/pay-types';
import { rupees } from '@/lib/hr/payroll-format';
import type { PersonRef } from '@/lib/hr/people';
import type { CompanyPart, LineDetail } from '@/lib/hr/run-types';
import { sentNumber } from '@/lib/hr/save-in-turn';

/** A month before the start worked out in the new way, beside the run of the payroll of before. Nothing of it is stored. The website's hooks/use-pay-trial and payroll/trial/TrialPage. */

export type TrialSums = { gross: string; deductions: string; net: string };
export type TrialLine = { name: string; type: PartType; amount: string; detail: LineDetail | null };
export type TrialPerson = {
  employee: PersonRef;
  employedDays: number;
  /** The numbers that can be typed for this person. */
  takes: NumberKind[];
  /** What is still open, and how it was worked out here all the same. */
  said: { code: string; text: string; link: string }[];
  /** Null: something has to be put right first, and `said` has it. */
  now: (TrialSums & { lines: TrialLine[] }) | null;
  /** Null: no payslip in the run of before. */
  before: TrialSums | null;
  difference: string | null;
  causes: string[];
};
export type Trial = {
  month: string;
  /** What holds for the whole company. */
  notes: string[];
  /** There is a run of the payroll of before to compare with. */
  hasRun: boolean;
  employer: CompanyPart & { pfAdmin: string };
  totals: { now: TrialSums; before: TrialSums | null };
  people: TrialPerson[];
};

/** What is typed for one person, and for everybody by their id. It is only in the memory of the page. */
export type Numbers = Partial<Record<NumberKind, string>>;
export type TypedNumbers = Readonly<Record<string, Numbers>>;

/** From the first month on the run itself is a draft to look at, so only those before it can be tried. */
export const trialMonths = (today: string, firstMonth: string | null): string[] => firstMonths(today).filter((month) => !firstMonth || month < firstMonth);
/** The month in the address, else the last one, else the newest that there is. */
export const trialMonth = (asked: string | undefined, months: readonly string[], today: string): string | undefined => [asked, addMonths(today.slice(0, 7), -1)].find((one) => one !== undefined && months.includes(one)) ?? months[months.length - 1];

/** It is a calculation of a whole company. */
const TRIAL_MS = 120_000;
export const trialRequest = (month: string, typed: TypedNumbers): HrRequest => ({
  path: '/payroll/trial', isOne: true, preview: true, timeoutMs: TRIAL_MS,
  body: { month, numbers: Object.entries(typed).flatMap(([employeeId, numbers]) => Object.entries(numbers).map(([kind, number]) => ({ employeeId, kind, number }))) },
});

/** The refusals after which nothing of an earlier answer may stay: somebody is not there any more, as when their pay was hidden, or this person may not see pay any more. */
const ENDS: ReadonlySet<number | undefined> = new Set([400, 403, 404]);
export const endsTrial = (error: unknown): boolean => ENDS.has(describeError(error).status);
/** A number was typed for somebody who is not there any more. The server does not say for whom, and refuses the whole month as long as it gets it. */
export const isAboutNumbers = (error: unknown): boolean => endsTrial(error) && refusalDetails(error).field === 'numbers';
export const NUMBERS_GONE = 'The month was not worked out: somebody for whom you typed a number is not in it any more. All the numbers that you typed were taken out, so type those you need again.';

/** As the server reads a number. Whether it fits the month, the server says beside the person. */
const A_NUMBER = /^\d{1,3}(\.\d{1,2})?$/;
export function trialNumbers(takes: readonly NumberKind[], values: Record<NumberKind, string>): { numbers: Numbers; problems: Record<string, string> } {
  const typed = takes.map((kind) => [kind, sentNumber(values[kind])] as const).filter(([, number]) => number);
  return { numbers: Object.fromEntries(typed), problems: Object.fromEntries(typed.filter(([, number]) => !A_NUMBER.test(number)).map(([kind]) => [kind, 'Type a number such as 2 or 1.5.'])) };
}
export const trialValues = (numbers: Numbers = {}) => Object.fromEntries(NUMBER_KINDS.map((kind) => [kind, numbers[kind] ?? ''])) as Record<NumberKind, string>;
/** The same as before, so that nothing says that it has to be worked out again. */
export const withNumbers = (typed: TypedNumbers, employeeId: string, numbers: Numbers): TypedNumbers => (JSON.stringify(typed[employeeId] ?? {}) === JSON.stringify(numbers) ? typed : { ...typed, [employeeId]: numbers });
/** "2 unpaid days", one for each that was typed. */
export const typedTexts = (numbers: Numbers = {}): string[] => NUMBER_KINDS.flatMap((kind) => { const number = numbers[kind]; return number ? [numberText(kind, number)] : []; });
/** What is put right with a number of this page. */
const TYPED_HERE: readonly string[] = ['HOURS_MISSING', 'INPUT_DOES_NOT_FIT'];
export const isTypedHere = (code: string, { takes }: Pick<TrialPerson, 'takes'>) => TYPED_HERE.includes(code) && takes.length > 0;

export type TrialTotal = { label: string; value: string; caption: string };
/** The difference is that of the people who have both: a gap in the data is no change of pay. The server says it for each of them. */
export function trialTotals({ totals: { before, now }, people }: Pick<Trial, 'totals' | 'people'>): TrialTotal[] {
  const compared = people.flatMap(({ difference }) => (difference === null ? [] : [difference]));
  const together = compared.reduce((sum, difference) => sum + paise(difference), 0) / 100;
  return [
    ...(before ? [{ label: 'Before', value: rupees(before.net), caption: 'net pay in the run of before' }] : []),
    { label: 'New', value: rupees(now.net), caption: 'net pay in the new way' },
    ...(compared.length > 0 ? [{ label: 'Difference', value: netChangeText(String(together), '0'), caption: compared.length < people.length ? `for ${compared.length} of ${people.length} people` : 'for everybody together' }] : []),
  ];
}
/** A deduction that is taken stands with its sign. */
export const trialAmount = ({ type, amount }: Pick<TrialLine, 'type' | 'amount'>) => (type === 'DEDUCTION' && Number(amount) > 0 ? `-${rupees(amount)}` : rupees(amount));
