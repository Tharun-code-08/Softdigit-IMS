import { ConflictException } from '@nestjs/common';
import type { PayrollMethod, Prisma } from '@prisma/client';
import { methodOf, monthInWords } from './pay-months';

/**
 * The older payroll leaves the months and the runs of the new one alone. This is the only run of a month that it knows, and
 * every older website too.
 */
export const RUN_OF_A_MONTH = { type: 'MONTHLY', ownerOnly: false } as const satisfies Prisma.PayrollRunWhereInput;

/** Before a run is made. `isOn`: the new payroll is switched on for the company. */
export function assertSimpleMonth(month: Date, firstMonth: Date | null, isOn: boolean): void {
  if (!firstMonth || methodOf(month, firstMonth) === 'SIMPLE') return;
  const from = `From ${monthInWords(firstMonth)} on the new payroll makes the runs`;
  throw isOn
    ? new ConflictException({ message: `${from}. They are not ready yet.`, code: 'RUN_NOT_READY' })
    : new ConflictException({ message: `${from}, and it is switched off for your company at the moment.`, code: 'PAYROLL_PAUSED' });
}

const REFUSALS = {
  STEP: { message: 'This run belongs to the new payroll, which cannot change it yet.', code: 'RUN_NOT_READY' },
  LINES: { message: 'Bonuses and deductions of this run are typed under Inputs on the website.', code: 'USE_INPUTS' },
  PAY: { message: 'Who was paid is recorded in the list of payments of this run on the website.', code: 'USE_PAYMENTS' },
};

/** Before a step of a run, a change of its payslip lines, or its payment. A run without a method is one of the older payroll. */
export function assertSimpleRun({ method }: { method?: PayrollMethod }, step: keyof typeof REFUSALS): void {
  if (method === 'FULL') throw new ConflictException(REFUSALS[step]);
}
