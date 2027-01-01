import { addDays, addMonths, formatMonth, formatRange, longDate } from '@/lib/hr/dates';
import { lengthText } from '@/lib/hr/day-text';
import type { ClosedDays, InputPerson, MoneyKind, NumberKind, PayInput, PfMissedPayer } from '@/lib/hr/input-types';
import { rupees, type RunType } from '@/lib/hr/payroll-format';

/** The words for what is typed for a month. Which numbers count for whom is up to the server. The website's features/hr/payroll/month/input-text, and the words of its InputsDrawer and AmountDialogs. */

export const NUMBER_LABELS: Record<NumberKind, string> = {
  UNPAID_DAYS: 'Unpaid days', HOURS: 'Normal hours', EXTRA_HOURS: 'Extra hours', HOLIDAYS_WORKED: 'Holidays worked', FREE_DAYS: 'Paid free days',
};
const NUMBERS: Record<NumberKind, [one: string, many: string]> = {
  UNPAID_DAYS: ['unpaid day', 'unpaid days'], HOURS: ['hour', 'hours'], EXTRA_HOURS: ['extra hour', 'extra hours'],
  HOLIDAYS_WORKED: ['holiday worked', 'holidays worked'], FREE_DAYS: ['free day', 'free days'],
};
/** "2 unpaid days" */
export const numberText = (kind: NumberKind, number: string) => `${number} ${NUMBERS[kind][Number(number) === 1 ? 0 : 1]}`;

export const MONEY_CHOICES: readonly { value: MoneyKind; title: string }[] = [
  { value: 'EARNING', title: 'Earning' }, { value: 'DEDUCTION', title: 'Deduction' }, { value: 'ARREARS_BY_HAND', title: 'Arrears of earlier months' },
  { value: 'INCOME_TAX', title: 'Income tax' }, { value: 'COURT_ORDER', title: 'Court order' }, { value: 'PF_MISSED', title: 'PF of an earlier month' },
  { value: 'NOTICE_PAY', title: 'Notice pay' }, { value: 'GRATUITY', title: 'Gratuity' },
];
export const isMoneyKind = (kind: PayInput['kind']): kind is MoneyKind => MONEY_CHOICES.some(({ value }) => value === kind);
/** Only in a leaver or an extra run. */
export const ONLY_IN_A_RUN: readonly MoneyKind[] = ['NOTICE_PAY', 'GRATUITY'];

type Called = Pick<PayInput, 'kind'> & Partial<Pick<PayInput, 'component' | 'missedMonth' | 'number'>>;
/** What something typed is called: the name of its part, or what it is. */
export function moneyName({ kind, component, missedMonth, number }: Called): string {
  if (typeof number === 'string') return numberText(kind as NumberKind, number);
  if (component) return component.name;
  switch (kind) {
    case 'LEAVE_OUT': return 'Left out of the run';
    case 'PF_MISSED': return `PF of ${missedMonth ? formatMonth(missedMonth) : 'an earlier month'}`;
    case 'HOLD': return 'Salary held';
    case 'INCOME_TAX': return 'Income tax';
    case 'NOTICE_PAY': return 'Notice pay';
    case 'GRATUITY': return 'Gratuity';
    case 'COURT_ORDER': return 'Court order';
    default: return 'Arrears';
  }
}
export const HOLD_TEXT = 'The payslip is made as usual. The money waits until somebody releases it.';
/** The second line under the name. */
export function moneyText({ kind, paidBy, consentReference }: Pick<PayInput, 'kind' | 'paidBy' | 'consentReference'>): string | undefined {
  if (kind === 'PF_MISSED') return paidBy === 'EMPLOYEE' ? `Paid by the employee, with the consent ${consentReference}` : 'Paid by the company';
  return kind === 'HOLD' ? HOLD_TEXT : MONEY_CHOICES.find(({ value }) => value === kind)?.title;
}
/** "2 unpaid days · Festival bonus ₹5,000" */
export const typedText = (inputs: readonly PayInput[]): string =>
  inputs.map((input) => (input.number === null && input.amount !== null ? `${moneyName(input)} ${rupees(input.amount)}` : moneyName(input))).join(' · ');

/** What can be typed for a person now. NUMBERS: the month is paid, and a corrected number leads to a difference. */
export function mayTypeNow({ mayType, state }: Pick<InputPerson, 'mayType' | 'state'>, isClosed: boolean): 'ALL' | 'NUMBERS' | 'NOTHING' {
  if (!mayType || state === 'IN_REVIEW' || (!state && isClosed)) return 'NOTHING';
  return state === 'APPROVED' ? 'NUMBERS' : 'ALL';
}
/** Whether only a leaver run can still pay or take something: the last day alone does not say so, because its month can be open. */
export const needsLeaverRun = ({ lastDay, inMonthlyRun }: Pick<InputPerson, 'lastDay' | 'inMonthlyRun'>) => !!lastDay && inMonthlyRun === false;

// The days of attendance.

export const openDaysText = (openDays: number) => `${openDays} ${openDays === 1 ? 'day is' : 'days are'} not closed yet`;
/** "176 h worked, 1.5 unpaid days, 12 h not paid", from the closed month. */
export function closedText({ openDays, unpaidDays, missedMinutes, normalMinutes, extraMinutes, holidaysWorked }: ClosedDays): string {
  if (openDays) return openDaysText(openDays);
  return [
    `${lengthText(normalMinutes)} worked`,
    unpaidDays > 0 && numberText('UNPAID_DAYS', String(unpaidDays)),
    missedMinutes > 0 && `${lengthText(missedMinutes)} not paid`,
    extraMinutes > 0 && `${lengthText(extraMinutes)} extra time`,
    holidaysWorked > 0 && numberText('HOLIDAYS_WORKED', String(holidaysWorked)),
  ].filter(Boolean).join(', ');
}
/** Each of them with its name. */
export const closedFacts = ({ unpaidDays, missedMinutes, normalMinutes, permissionMinutes, extraMinutes, holidaysWorked }: ClosedDays): { label: string; value: string | number }[] => [
  { label: 'Unpaid days', value: unpaidDays }, { label: 'Time not paid', value: lengthText(missedMinutes) }, { label: 'Worked', value: lengthText(normalMinutes) },
  { label: 'Paid permission', value: lengthText(permissionMinutes) }, { label: 'Extra time', value: lengthText(extraMinutes) }, { label: 'Holidays with double pay', value: holidaysWorked },
];
export const untimedText = (untimedDays: number) => `${untimedDays} working ${untimedDays === 1 ? 'day was' : 'days were'} before attendance began`;
export const monthClosePath = (month: string) => `/hr/month-close?month=${month}`;

/** Who pays the days of a maternity leave. */
export const MATERNITY_PAYERS = [{ value: 'COMPANY', label: 'The company pays' }, { value: 'ESI', label: 'ESI pays' }] as const;
export const MATERNITY_HELP = 'When ESI pays, the days are not paid here, and nobody counts as absent. The answer holds for 12 months.';
export const maternityText = (paidBy: 'COMPANY' | 'ESI' | null) => {
  const said = MATERNITY_PAYERS.find(({ value }) => value === paidBy);
  return said ? `${said.label}.` : 'Nobody has said yet who pays these days.';
};

// The fields.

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

// What stands over the fields.

/** In the draft of a run that settles the difference itself. */
const HERE: Record<Exclude<RunType, 'MONTHLY'>, string> = {
  LEAVER: 'This run settles the difference.', EXTRA: 'This run pays what was too little. What was too much stays open for a later run.',
};
/** The run on whose page something is typed. `isOwn`: the Owner's own. */
export type InputRun = { type: RunType; isOwn: boolean; /** Past the draft. */ isClosed: boolean };
/** Which run settles the difference of a month that is paid. */
export function differenceText(person: Pick<InputPerson, 'lastDay' | 'inMonthlyRun'>, { type, isOwn, isClosed }: InputRun): string {
  if (type !== 'MONTHLY' && !isClosed) return HERE[type];
  if (needsLeaverRun(person)) return 'The next leaver run settles the difference.';
  return isOwn
    ? 'A later run of your own pays what was too little. It takes back what was too much only while the pay is hidden.'
    : 'A later monthly run of this person takes the difference, as arrears or as overpaid pay.';
}
/** Of a month that is paid: what a number does that is put right now. */
export const correctionText = (person: Pick<InputPerson, 'lastDay' | 'inMonthlyRun' | 'closed' | 'collectOutside'>, run: InputRun): string =>
  [person.closed ? 'A paid day that you change under Month close does not change that payslip.' : 'A number that you put right here does not change that payslip.', ...(person.collectOutside ? [] : [differenceText(person, run)])].join(' ');
/** Of a month whose run was finished without the person. */
export function notPaidText(person: Pick<InputPerson, 'lastDay' | 'inMonthlyRun'>, { type, isClosed }: InputRun): string {
  if (type !== 'MONTHLY' && !isClosed) return 'It is still open, and this run pays it.';
  return needsLeaverRun(person) ? 'It is still open. The next leaver run pays it.' : 'It is still open. A later run pays it.';
}

// An amount.

/** What to write into the reason. */
const REASONS: Partial<Record<MoneyKind, string>> = {
  INCOME_TAX: 'The server does not work it out. Type what your accountant gives you, and write where it comes from.',
  NOTICE_PAY: 'For a notice that the company did not give. Not for a notice that was not served: that is never taken from pay.',
  GRATUITY: 'The server does not work it out. Type what your accountant gives you, and write where it comes from.',
  COURT_ORDER: 'It is taken in full, before everything but PF, ESI and tax. Write the court and the number of the order.',
};
/** `isDamage`: the part that was chosen is for damage. */
export function reasonHelp(kind: MoneyKind, month: string, isDamage: boolean): string {
  if (kind === 'ARREARS_BY_HAND') return `For months before ${formatMonth(month)}. Say in the reason which ones.`;
  return isDamage ? 'Write what was damaged, and what the person said about it.' : REASONS[kind] ?? 'Everybody who sees pay can read it.';
}
export const ARREARS_HELP = 'PF and ESI are taken on them as on the pay of this month. For a raise of earlier months, ask your accountant about ESI.';
export const PF_PAYERS: { value: PfMissedPayer; title: string }[] = [
  { value: 'COMPANY', title: 'The company pays it' }, { value: 'EMPLOYEE', title: 'The employee pays it, with the consent of the inspector' },
];
