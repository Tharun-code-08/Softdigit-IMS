import { sentAmount, wrongAmount } from '@/lib/hr/amounts';
import { MONEY_CHOICES, ONLY_IN_A_RUN } from '@/lib/hr/input-text';
import type { MissedPf, MoneyKind, PfMissedPayer } from '@/lib/hr/input-types';
import { addInputRequest } from '@/lib/hr/save-in-turn';
import type { PayPart } from '@/lib/hr/pay-types';

/** An earning or a deduction for one month, or what is still owed from the months before it. The website's payroll/month/AmountDialogs. */
export type AmountForm = { kind: MoneyKind; componentId: string; amount: string; missedMonth: string; paidBy: PfMissedPayer; consentReference: string; reason: string };

/** What can be typed. `takes`: of a leaver or an extra run, for which it is typed. Without them it is for the month, and PF only when some is missing. */
export const amountKinds = (takes: readonly string[] | null, missedPf: readonly MissedPf[]) =>
  MONEY_CHOICES.filter(({ value }) => (takes ? takes.includes(value) : !ONLY_IN_A_RUN.includes(value) && (value !== 'PF_MISSED' || missedPf.length > 0)));
export const newAmount = (kind: MoneyKind, missedPf: readonly MissedPf[]): AmountForm => ({ kind, componentId: '', amount: '', missedMonth: missedPf.length === 1 ? missedPf[0].month : '', paidBy: 'COMPANY', consentReference: '', reason: '' });

/** An earning or a deduction has a part of the pay. */
export const isOfPart = (kind: MoneyKind): kind is 'EARNING' | 'DEDUCTION' => kind === 'EARNING' || kind === 'DEDUCTION';
/** Those that can be used. One that was chosen for the other type is gone with it. */
export const partsFor = (parts: readonly PayPart[], kind: MoneyKind): PayPart[] => parts.filter((part) => part.isActive && part.type === kind && !!part.kind && part.kind !== 'OLD_STATUTORY');

/** The fields on the screen, where a refusal can be marked. */
export function amountFields({ kind, paidBy }: Pick<AmountForm, 'kind' | 'paidBy'>): string[] {
  return [...(isOfPart(kind) ? ['componentId'] : []), ...(kind === 'PF_MISSED' ? ['missedMonth', 'paidBy', ...(paidBy === 'EMPLOYEE' ? ['consentReference'] : [])] : ['amount']), 'reason'];
}
/** `part`: the chosen one that can be used. */
export function amountProblems({ kind, amount, missedMonth, paidBy, consentReference, reason }: AmountForm, part: Pick<PayPart, 'id'> | undefined): Record<string, string> {
  const isPf = kind === 'PF_MISSED';
  const wrong = isPf ? undefined : wrongAmount(amount);
  return {
    ...(isOfPart(kind) && !part ? { componentId: 'Choose a part.' } : {}),
    ...(wrong ? { amount: wrong } : {}),
    ...(isPf && !missedMonth ? { missedMonth: 'Choose a month.' } : {}),
    ...(isPf && paidBy === 'EMPLOYEE' && !consentReference.trim() ? { consentReference: "Type the reference of the inspector's written consent. Without it the company pays this share." } : {}),
    ...(reason.trim() ? {} : { reason: 'Write why.' }),
  };
}
export type InputFor = { employeeId: string; month: string; /** A leaver or an extra run, in which alone it counts. */ runId?: string };
/** Without the key, which goes by it. */
export function amountInput({ kind, amount, missedMonth, paidBy, consentReference, reason }: AmountForm, part: Pick<PayPart, 'id'> | undefined, { employeeId, month, runId }: InputFor): object {
  const common = { employeeId, month, reason: reason.trim() };
  if (kind === 'PF_MISSED') return { ...common, kind, missedMonth, paidBy, consentReference: paidBy === 'EMPLOYEE' ? consentReference.trim() : null };
  return { ...common, kind, ...(isOfPart(kind) ? { componentId: part?.id } : {}), amount: sentAmount(amount), ...(runId ? { runId } : {}) };
}
/** Holds the salary of a month, or leaves somebody out of its monthly run. */
export const wordInput = (kind: 'HOLD' | 'LEAVE_OUT', { employeeId, month }: InputFor, reason: string) => ({ employeeId, month, kind, reason: reason.trim() });
export const withKey = (input: object, key: string) => addInputRequest({ ...input, key });

/** Who pays while somebody is on maternity leave. */
export const maternityRequest = (employeeId: string, answer: { version: number; paidBy: 'COMPANY' | 'ESI' }) => ({ path: `/payroll/employees/${encodeURIComponent(employeeId)}/maternity`, body: answer, isOne: true as const });
