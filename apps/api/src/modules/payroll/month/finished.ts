import { type HrOwed, type PayslipLine, type PayslipStatutory, Prisma } from '@prisma/client';
import { monthStart, monthText } from '../pay-months';
import { groupBy } from '../run-staff';
import type { FinishedPay } from '../statutory/missed-pf';
import type { Owed } from './deductions';
import type { LineDetail } from './month-lines';

/** What the finished runs of the new payroll say about one person. Only they count as paid, and as taken. No database here. */
export const FINISHED = { method: 'FULL', status: { not: 'DRAFT' } } as const satisfies Prisma.PayrollRunWhereInput;
/** So many months before a run are looked at again. */
export const MONTHS_BACK = 12;
/** The lines with which a month takes something of an earlier one. */
export const FOR_EARLIER_MONTHS = { OR: [{ kind: 'PF_MISSED' }, { owedId: { not: null } }] } satisfies Prisma.PayslipLineWhereInput;

export type FinishedPayslip = {
  statutory: Pick<PayslipStatutory, 'month' | 'wages' | 'pfEmployee' | 'pension' | 'pfEmployer' | 'insurance'>[];
  lines: Pick<PayslipLine, 'owedId' | 'amount' | 'detail'>[];
};

/** Added up. Nothing counts as 0. */
export const addUp = (amounts: (Prisma.Decimal | string | null)[]): Prisma.Decimal => amounts.reduce<Prisma.Decimal>((all, amount) => all.plus(amount ?? 0), new Prisma.Decimal(0));

export const missedPfIn = (lines: readonly Pick<PayslipLine, 'detail'>[]) =>
  lines.flatMap(({ detail }) => {
    const from = detail as LineDetail | null;
    return from?.of === 'PF_MISSED' ? [from] : [];
  });

/**
 * The months for which a person has a finished payslip, the oldest first, each with everything that was taken for it. Whether there
 * is one is asked nowhere else.
 */
export function finishedPay(payslips: readonly FinishedPayslip[]): FinishedPay[] {
  const missed = missedPfIn(payslips.flatMap(({ lines }) => lines));
  const months = groupBy(payslips.flatMap(({ statutory }) => statutory), ({ month }) => monthText(month));
  return [...months].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, rows]) => {
    const since = missed.filter((one) => one.month === month);
    return {
      month: monthStart(month), wages: addUp(rows.map(({ wages }) => wages)),
      pf: {
        employee: addUp([...rows.map(({ pfEmployee }) => pfEmployee), ...since.map(({ employee }) => employee)]),
        pension: addUp([...rows, ...since].map(({ pension }) => pension)),
        employer: addUp([...rows.map(({ pfEmployer }) => pfEmployer), ...since.map(({ employer }) => employer)]),
        insurance: addUp([...rows, ...since].map(({ insurance }) => insurance)),
      },
    };
  });
}

/** What is still open of the deductions that earlier months left over. */
export function stillOwed(owed: readonly Pick<HrOwed, 'id' | 'month' | 'componentId' | 'amount'>[], payslips: readonly FinishedPayslip[]): Owed[] {
  const lines = payslips.flatMap((payslip) => payslip.lines);
  return owed.flatMap(({ id, month, componentId, amount }) => {
    const open = amount.minus(addUp(lines.filter(({ owedId }) => owedId === id).map((line) => line.amount)));
    return open.gt(0) ? [{ id, month: month!, componentId: componentId!, open }] : [];
  });
}
