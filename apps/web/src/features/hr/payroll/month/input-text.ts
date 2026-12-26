import type { ClosedDays, InputPerson, MoneyKind, NumberKind, PayInput } from '@/hooks/use-pay-inputs';
import { lengthText } from '../../attendance/day-text';
import { addDays, addMonths, formatMonth, formatRange, longDate } from '../../data/dates';
import type { Choice } from '../../ui/fields';
import { rupees } from '../payroll-format';

/** The words for what HR types for a month. The server decides which numbers count for whom. */

export const NUMBER_LABELS: Record<NumberKind, string> = {
  UNPAID_DAYS: 'Unpaid days', HOURS: 'Normal hours', EXTRA_HOURS: 'Extra hours', HOLIDAYS_WORKED: 'Holidays worked', FREE_DAYS: 'Paid free days',
};
const NUMBERS: Record<NumberKind, [one: string, many: string]> = {
  UNPAID_DAYS: ['unpaid day', 'unpaid days'], HOURS: ['hour', 'hours'], EXTRA_HOURS: ['extra hour', 'extra hours'],
  HOLIDAYS_WORKED: ['holiday worked', 'holidays worked'], FREE_DAYS: ['free day', 'free days'],
};
/** "2 unpaid days" */
export const numberText = (kind: NumberKind, number: string) => `${number} ${NUMBERS[kind][Number(number) === 1 ? 0 : 1]}`;

/** An amount above 0, as the server takes it. */
export const AN_AMOUNT = /^(?=.*[1-9])\d{1,9}(\.\d{1,2})?$/;
export const WRONG_AMOUNT = 'Type an amount above 0, such as 5000 or 5000.50.';

export const MONEY_CHOICES: Choice<MoneyKind>[] = [
  { value: 'EARNING', title: 'Earning' }, { value: 'DEDUCTION', title: 'Deduction' }, { value: 'ARREARS_BY_HAND', title: 'Arrears of earlier months' },
  { value: 'INCOME_TAX', title: 'Income tax' }, { value: 'COURT_ORDER', title: 'Court order' }, { value: 'PF_MISSED', title: 'PF of an earlier month' },
  { value: 'NOTICE_PAY', title: 'Notice pay' }, { value: 'GRATUITY', title: 'Gratuity' },
];
export const isMoneyKind = (kind: PayInput['kind']): kind is MoneyKind => MONEY_CHOICES.some(({ value }) => value === kind);
/** Only in a leaver or an extra run. */
export const ONLY_IN_A_RUN: readonly MoneyKind[] = ['NOTICE_PAY', 'GRATUITY'];
/** What something typed is called: the name of its part, or what it is. */
export function moneyName({ kind, component, missedMonth, number }: Pick<PayInput, 'kind' | 'component' | 'missedMonth'> & Partial<Pick<PayInput, 'number'>>): string {
  if (typeof number === 'string') return numberText(kind as NumberKind, number);
  if (component) return component.name;
  if (kind === 'LEAVE_OUT') return 'Left out of the run';
  if (kind === 'PF_MISSED') return `PF of ${missedMonth ? formatMonth(missedMonth) : 'an earlier month'}`;
  if (kind === 'HOLD') return 'Salary held';
  if (kind === 'INCOME_TAX') return 'Income tax';
  if (kind === 'NOTICE_PAY') return 'Notice pay';
  if (kind === 'GRATUITY') return 'Gratuity';
  return kind === 'COURT_ORDER' ? 'Court order' : 'Arrears';
}
/** The second line under the name. */
export function moneyText({ kind, paidBy, consentReference }: Pick<PayInput, 'kind' | 'paidBy' | 'consentReference'>): string | undefined {
  if (kind === 'PF_MISSED') return paidBy === 'EMPLOYEE' ? `Paid by the employee, with the consent ${consentReference}` : 'Paid by the company';
  if (kind === 'HOLD') return 'The payslip is made as usual. The money waits until somebody releases it.';
  return MONEY_CHOICES.find(({ value }) => value === kind)?.title;
}

/** "2 unpaid days · Festival bonus ₹5,000" */
export const typedText = (inputs: readonly PayInput[]) =>
  inputs.map((input) => {
    if (input.number !== null) return numberText(input.kind as NumberKind, input.number);
    return input.amount === null ? moneyName(input) : `${moneyName(input)} ${rupees(input.amount)}`;
  }).join(' · ');

/**
 * What can be typed for a person now. NUMBERS: the month is paid, and a corrected number leads to a difference. An older server does not
 * say how far the month of a person is, so there the run decides.
 */
export function mayTypeNow({ mayType, state }: Pick<InputPerson, 'mayType' | 'state'>, isClosed: boolean): 'ALL' | 'NUMBERS' | 'NOTHING' {
  if (!mayType || state === 'IN_REVIEW' || (!state && isClosed)) return 'NOTHING';
  return state === 'APPROVED' ? 'NUMBERS' : 'ALL';
}

/** Whether only a leaver run can still pay or take something: the last day alone does not say so, because its month can be open. */
export const needsLeaverRun = ({ lastDay, inMonthlyRun }: Pick<InputPerson, 'lastDay' | 'inMonthlyRun'>) => !!lastDay && inMonthlyRun === false;

/** "1.5 unpaid days, 12 h not paid, 176 h worked", from the closed month. */
export function closedText({ openDays, unpaidDays, missedMinutes, normalMinutes, extraMinutes, holidaysWorked }: ClosedDays): string {
  if (openDays) return `${openDays} ${openDays === 1 ? 'day is' : 'days are'} not closed yet`;
  return [
    `${lengthText(normalMinutes)} worked`,
    unpaidDays > 0 && numberText('UNPAID_DAYS', String(unpaidDays)),
    missedMinutes > 0 && `${lengthText(missedMinutes)} not paid`,
    extraMinutes > 0 && `${lengthText(extraMinutes)} extra time`,
    holidaysWorked > 0 && numberText('HOLIDAYS_WORKED', String(holidaysWorked)),
  ].filter(Boolean).join(', ');
}
export const monthClosePath = (month: string) => `/hr/month-close?month=${month}`;


/** On which days the extras count, for somebody for whom they count on only some of them. '' for everybody else. */
export function extrasText({ withoutExtras }: Pick<InputPerson, 'withoutExtras'>, month: string): string {
  if (!withoutExtras.length) return '';
  const [{ from, to }, ...others] = withoutExtras;
  if (!others.length && to === addDays(`${addMonths(month, 1)}-01`, -1)) return `Only for the days before ${longDate(from)}.`;
  if (!others.length && from === `${month}-01`) return `Only for the days from ${longDate(addDays(to, 1))} on.`;
  return `Not for ${withoutExtras.map((days) => formatRange(days.from, days.to)).join(' and ')}.`;
}

const FIRST_HOURS = 'Leave out the first 8 hours of a day under Holidays worked.';

/** What to type into a field, for this person. */
export function helpText(kind: NumberKind, person: Pick<InputPerson, 'takes' | 'withoutExtras' | 'closed'>, month: string): string {
  const { takes, closed } = person;
  if (!takes.includes(kind)) return 'This does not count for this person any more. Empty the field to take it out.';
  if (closed) {
    const days = `the ${closed.untimedDays} working ${closed.untimedDays === 1 ? 'day' : 'days'} before attendance began`;
    return kind === 'HOURS' ? `Hours worked on ${days}. Type 0 when there were none.` : `Whole or half days of ${days}. Leave it empty when there were none.`;
  }
  // Without pay for the month there is pay by the hour, and free days are asked for only with it.
  const isPerHour = takes.includes('FREE_DAYS') || !takes.includes('UNPAID_DAYS');
  const sentences = (...texts: string[]) => texts.filter(Boolean).join(' ');
  const extras = extrasText(person, month);
  switch (kind) {
    case 'UNPAID_DAYS':
      return 'Whole or half days. Days off and holidays between them stay paid. Agreed unpaid leave for the whole month: type only the working days. Absent without leave on every working day: type all days of the month, because then days off are not paid either.';
    case 'HOURS':
      return sentences(
        isPerHour
          ? `Hours worked and paid permission${takes.includes('EXTRA_HOURS') ? ', without extra hours' : ''}. Type 0 when there were none.`
          : 'Only needed with extra hours. The hours really worked, without extra hours, leave and permission: the pay of the month is divided by them.',
        takes.includes('HOLIDAYS_WORKED') ? FIRST_HOURS : '',
      );
    case 'EXTRA_HOURS':
      return sentences(extras, 'Hours above 8 in a day, or above 48 in a week from Sunday to Saturday: for each week the larger of the two, not both. A week counts in the month of its Saturday. Paid at twice the rate.');
    case 'HOLIDAYS_WORKED':
      return sentences(
        extras,
        "Paid holidays with work, when the person chose double pay. Each adds one day's pay, however short the work was.",
        isPerHour ? "Counts as 8 hours. Is the normal day of this person shorter? Leave it empty and type one day's pay as an earning." : '',
      );
    case 'FREE_DAYS':
      return sentences(extras, 'Paid holidays, also those worked with double pay; a festival holiday only after 30 days of service in the last 90; days off after a full week, in the month in which that week ends; paid leave. One day is 8 hours, half a day 4.');
  }
}
