import { AN_AMOUNT, WRONG_AMOUNT } from '@/lib/hr/amounts';
import { monthsText } from '@/lib/hr/dates';
import { LEAVE_KINDS, type LeaveKind, type PayInput, type RunTyped, type UnusedLeave } from '@/lib/hr/input-types';
import { rupees } from '@/lib/hr/payroll-format';
import { addInputRequest, isSameNumber, sentNumber, storedIn, valueIn, type Plan, type Stored } from '@/lib/hr/save-in-turn';

/** The numbers from which the server works out what unused leave is worth in a last pay. Nothing of it is worked out here. The website's payroll/run/RunInputs. */

/** As the numbers of a month: what is typed, and what stood there when it was read last. */
export type LeaveForm = Record<LeaveKind, string> & { reason: string; stored: Stored<LeaveKind> };
/** As long as nobody has typed the days, those of the leave here are proposed. */
export const leaveForm = (stored: Stored<LeaveKind>, { left }: Pick<UnusedLeave, 'left'>): LeaveForm => ({
  LEAVE_DAYS: stored.LEAVE_DAYS ? valueIn(stored.LEAVE_DAYS) : left ?? '', DAYS_WORKED: valueIn(stored.DAYS_WORKED), PAY_BEFORE: valueIn(stored.PAY_BEFORE), EARLIER_DAYS: valueIn(stored.EARLIER_DAYS), EARLIER_PAY: valueIn(stored.EARLIER_PAY),
  reason: '', stored,
});

export const LEAVE_LABELS: Record<LeaveKind, string> = {
  LEAVE_DAYS: 'Unused days of earned leave', DAYS_WORKED: 'Days worked', PAY_BEFORE: 'Pay before the new payroll', EARLIER_DAYS: 'Days worked in the last month with work', EARLIER_PAY: 'Pay of the last month with work',
};
/** With the months that it is about. */
export function leaveLabel(kind: LeaveKind, { months, before }: Pick<UnusedLeave, 'months' | 'before'>): string {
  if (kind === 'DAYS_WORKED') return `Days worked, ${monthsText(months.from, months.to)}`;
  return kind === 'PAY_BEFORE' && before ? `Pay of ${monthsText(before.from, before.to)}` : LEAVE_LABELS[kind];
}
export function leaveHelp(kind: LeaveKind, name: string, { left }: Pick<UnusedLeave, 'left'>): string {
  switch (kind) {
    case 'LEAVE_DAYS': return left === null ? 'Type 0 when none are left.' : `By the leave of ${name} here ${left} are left on the last working day.`;
    case 'DAYS_WORKED': return `Days on which ${name} really worked, without days off, holidays and leave. 0 when there were none.`;
    case 'PAY_BEFORE': return 'The new payroll does not know it. Without extra time.';
    case 'EARLIER_DAYS': return 'The last month before these in which there was work says what a day of leave is worth.';
    case 'EARLIER_PAY': return 'Of that same month, without extra time. Name the month in the reason.';
  }
}

const isPay = (kind: LeaveKind) => kind === 'PAY_BEFORE' || kind === 'EARLIER_PAY';
/** What is asked. Without a day worked in the months that count, the last month with work says what a day is worth. */
export function askedKinds({ days, worked }: { days: string; worked: string }, { before }: Pick<UnusedLeave, 'before'>): LeaveKind[] {
  if (!(Number(days) > 0)) return ['LEAVE_DAYS'];
  if (worked && Number(worked) === 0) return ['LEAVE_DAYS', 'DAYS_WORKED', 'EARLIER_DAYS', 'EARLIER_PAY'];
  return ['LEAVE_DAYS', 'DAYS_WORKED', ...(before ? ['PAY_BEFORE' as const] : [])];
}

const A_NUMBER = /^\d{1,3}(\.\d{1,2})?$/;
const NO_PAY = /^0+(\.0{1,2})?$/;
function wrongIn(kind: LeaveKind, value: string, { left }: Pick<UnusedLeave, 'left'>): string | null {
  if (kind === 'PAY_BEFORE') return AN_AMOUNT.test(value) || NO_PAY.test(value) ? null : 'Type an amount, such as 18000. Type 0 when there was no pay.';
  if (kind === 'EARLIER_PAY') return AN_AMOUNT.test(value) ? null : WRONG_AMOUNT;
  if (!A_NUMBER.test(value) || (kind === 'EARLIER_DAYS' && Number(value) === 0)) return kind === 'LEAVE_DAYS' ? 'Type how many days are left. 0 when none are.' : 'Type a number of days, such as 25 or 25.5.';
  return kind === 'LEAVE_DAYS' && left !== null && Number(value) > Number(left) ? `At most ${left} days of earned leave are left.` : null;
}

/** `values`: with what is stored by now. Each of them belongs to this run alone. */
export function leavePlan(values: LeaveForm, { employeeId, month, runId, leave }: { employeeId: string; month: string; runId: string; leave: UnusedLeave }): Plan<LeaveKind> & { asked: LeaveKind[] } {
  const { stored } = values;
  const reason = values.reason.trim();
  const typed = Object.fromEntries(LEAVE_KINDS.map((kind) => [kind, sentNumber(values[kind])])) as Record<LeaveKind, string>;
  const asked = askedKinds({ days: typed.LEAVE_DAYS, worked: typed.DAYS_WORKED }, leave);
  const changed = asked.filter((kind) => !stored[kind] || !isSameNumber(typed[kind], valueIn(stored[kind])));
  const wrong = Object.fromEntries(asked.flatMap((kind) => { const text = wrongIn(kind, typed[kind], leave); return text ? [[kind, text]] : []; })) as Record<string, string>;
  return {
    asked,
    changed,
    typed,
    problems: { ...wrong, ...(changed.length > 0 && !reason ? { reason: 'Write why.' } : {}) },
    requestOf: (kind, keyFor) => {
      const add = { employeeId, month, runId, kind, ...(isPay(kind) ? { amount: typed[kind] } : { number: typed[kind] }), replaces: stored[kind]?.id ?? null, reason };
      return addInputRequest({ ...add, key: keyFor(add) });
    },
  };
}

/** What stands on the card of somebody's last pay. */
export function leaveFacts(inputs: readonly PayInput[], leave: UnusedLeave): { label: string; value: string }[] {
  const stored = storedIn(inputs, LEAVE_KINDS);
  const shown = (kind: LeaveKind) => { const input = stored[kind]; return input && (isPay(kind) ? rupees(input.amount) : valueIn(input)); };
  const days = shown('LEAVE_DAYS');
  return askedKinds({ days: days ?? '', worked: shown('DAYS_WORKED') ?? '' }, leave).map((kind) => ({
    label: leaveLabel(kind, leave), value: shown(kind) ?? (kind === 'LEAVE_DAYS' && leave.isAsked === false ? 'Asked in an earlier leaver run' : 'Not typed yet'),
  }));
}
/** The person of a run in the newest answer. */
export const typedFor = (people: readonly RunTyped[] | undefined, employeeId: string): RunTyped | undefined => people?.find((one) => one.employeeId === employeeId);
