import { ConflictException } from '@nestjs/common';
import type { PayrollMethod, PayrollRun, Prisma } from '@prisma/client';
import { methodOf, monthInWords } from './pay-months';

/**
 * The older payroll leaves the months and the runs of the new one alone. This is the only run of a month that it knows, and
 * every older website too.
 */
export const RUN_OF_A_MONTH = { type: 'MONTHLY', ownerOnly: false } as const satisfies Prisma.PayrollRunWhereInput;

/** What the name of a file with everybody of a run says after its month: which run it is, and whether pay stands in it that only the Owner sees. The files of a month lie in one folder, and not each of them is for others. */
export const markInName = ({ id, type, ownerOnly }: Pick<PayrollRun, 'id' | 'type' | 'ownerOnly'>, hasHidden: boolean): string =>
  `${type === 'MONTHLY' ? '' : `-${type.toLowerCase()}-${id.slice(0, 4)}`}${ownerOnly ? '-own' : hasHidden ? '-with-hidden-pay' : ''}`;

const paused = (message: string) => new ConflictException({ message, code: 'PAYROLL_PAUSED' });

/** Which payroll makes the run of a month. `isOn`: the new one is switched on for the company. */
export function methodOfNewRun(month: Date, firstMonth: Date | null, isOn: boolean): PayrollMethod {
  const method = methodOf(month, firstMonth);
  if (method === 'FULL' && !isOn) throw paused(`From ${monthInWords(firstMonth!)} on the new payroll makes the runs, and it is switched off for your company at the moment.`);
  return method;
}

/** Before a run of the new payroll is calculated, and before each step of it. */
export function assertGoesOn(isOn: boolean): void {
  if (!isOn) throw paused('The new payroll is switched off for your company at the moment, so this run waits.');
}

const REFUSALS = {
  LINES: { message: 'Bonuses and deductions of this run are typed under Inputs on the website.', code: 'USE_INPUTS' },
  PAY: { message: 'Who was paid is recorded in the list of payments of this run on the website.', code: 'USE_PAYMENTS' },
};

/** Before a change of the payslip lines of a run, or its payment. A run without a method is one of the older payroll. */
export function assertSimpleRun({ method }: { method?: PayrollMethod }, change: keyof typeof REFUSALS): void {
  if (method === 'FULL') throw new ConflictException(REFUSALS[change]);
}
