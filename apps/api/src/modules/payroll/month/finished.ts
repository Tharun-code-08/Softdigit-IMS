import { type HrOwed, type HrOwedPayment, type PayslipLine, type PayslipStatutory, Prisma } from '@prisma/client';
import { monthStart, monthText } from '../pay-months';
import { groupBy } from '../run-staff';
import type { FinishedPay } from '../statutory/missed-pf';
import type { Advance } from '../owed/advance-plan';
import type { Overpaid, Owed } from './deductions';
import type { LineDetail, LinePart } from './month-lines';
import type { Booked } from './old-month';
import type { TakenFor } from './statutory';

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

export const missedPfIn = (lines: readonly { detail: unknown }[]) =>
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

/** The same months once a payslip has taken PF that was missed in them. */
export function plusMissed(finished: FinishedPay[], lines: readonly { detail: unknown }[]): FinishedPay[] {
  const missed = missedPfIn(lines);
  if (!missed.length) return finished;
  return finished.map((pay) => {
    const since = missed.filter((one) => one.month === monthText(pay.month));
    const more = (side: 'employee' | 'pension' | 'employer' | 'insurance') => addUp([pay.pf[side], ...since.map((one) => one[side])]);
    return { ...pay, pf: { ...pay.pf, employee: more('employee'), pension: more('pension'), employer: more('employer'), insurance: more('insurance') } };
  });
}

/** Without the taxes: what was taken of them is added up for each month in statutory/tax-facts.ts. */
export const NOT_TAKEN_HERE = { payslipId: true, companyId: true, professionalTax: true, professionalTaxBefore: true, welfareEmployee: true, welfareEmployer: true } as const satisfies Prisma.PayslipStatutoryOmit;
export type TakenRow = Omit<PayslipStatutory, keyof typeof NOT_TAKEN_HERE>;
type TakenColumn = 'wages' | 'pfWages' | 'pensionWages' | 'insuranceWages' | 'pfEmployee' | 'pension' | 'pfEmployer' | 'insurance' | 'esiWages' | 'esiEmployee' | 'esiEmployer';
/** Everything that finished payslips took for one month, whichever month they are for themselves. */
export function takenFor(month: Date, payslips: readonly { statutory: TakenRow[]; lines: Pick<PayslipLine, 'detail'>[] }[]): TakenFor {
  const rows = payslips.flatMap(({ statutory }) => statutory).filter((row) => row.month.getTime() === month.getTime());
  const missed = missedPfIn(payslips.flatMap(({ lines }) => lines)).filter((one) => one.month === monthText(month));
  const all = (column: TakenColumn) => addUp(rows.map((row) => row[column]));
  const since = (side: 'employee' | 'pension' | 'employer' | 'insurance') => addUp(missed.map((one) => one[side]));
  return {
    wages: all('wages'),
    pf: {
      wages: all('pfWages'), pensionWages: all('pensionWages'), insuranceWages: all('insuranceWages'),
      employee: all('pfEmployee').plus(since('employee')), pension: all('pension').plus(since('pension')), employer: all('pfEmployer').plus(since('employer')), insurance: all('insurance').plus(since('insurance')),
    },
    esi: { wages: all('esiWages'), employee: all('esiEmployee'), employer: all('esiEmployer') },
  };
}

/** What somebody owes, as it is stored. `payments`: what was paid back outside payroll and what was given up, without what was taken back. */
export type DebtRow = Pick<HrOwed, 'id' | 'kind' | 'month' | 'componentId' | 'amount' | 'givenOn' | 'monthlyCut' | 'firstCut' | 'skipped' | 'parts'> & { ownerOnly: boolean; payments: Pick<HrOwedPayment, 'how' | 'amount'>[] };

/** What is left of a debt: nothing is ever written over, so it is the amount less what payslips have taken and what was paid back or given up. */
export function openOf({ id, amount, payments = [] }: Pick<DebtRow, 'id' | 'amount'> & Partial<Pick<DebtRow, 'payments'>>, payslips: readonly Pick<FinishedPayslip, 'lines'>[]): Prisma.Decimal {
  const taken = payslips.flatMap(({ lines }) => lines).filter(({ owedId }) => owedId === id);
  return amount.minus(addUp([...taken, ...payments].map((one) => one.amount)));
}

/** What a run can take. `payslips`: of other finished runs. */
export function debtsOf(rows: readonly DebtRow[], payslips: readonly Pick<FinishedPayslip, 'lines'>[]): { owed: Owed[]; advances: Advance[]; overpaid: Overpaid[] } {
  const ofKind = (kind: DebtRow['kind']) => rows.filter((row) => row.kind === kind);
  const isOpen = ({ open }: { open: Prisma.Decimal }) => open.gt(0);
  return {
    owed: stillOwed(ofKind('OTHER'), payslips),
    advances: ofKind('ADVANCE').map((row) => ({ id: row.id, givenOn: row.givenOn!, monthlyCut: row.monthlyCut!, firstCut: row.firstCut!, skipped: row.skipped, open: openOf(row, payslips) })).filter(isOpen),
    overpaid: ofKind('OVERPAID').map((row) => ({ id: row.id, month: row.month!, parts: row.parts as LinePart[], open: openOf(row, payslips) })).filter(isOpen),
  };
}

/**
 * The plan of an advance as a run in review has taken it, once it was changed since: by the lines of the run itself. `slips`: the payslips
 * of the person in it.
 */
export function planThen(row: DebtRow, slips: readonly { month: Date; lines: readonly { owedId: string | null; detail: unknown }[] }[]): DebtRow {
  const askedIn = ({ lines }: (typeof slips)[number]) => {
    const detail = lines.find(({ owedId }) => owedId === row.id)?.detail as LineDetail | undefined;
    return detail?.of === 'ADVANCE' ? new Prisma.Decimal(detail.asked) : null;
  };
  // Each asked for the cut, or for less where the pay or the rest was smaller, which it is again.
  const monthlyCut = slips.reduce((most, slip) => Prisma.Decimal.max(most, askedIn(slip) ?? 0), new Prisma.Decimal(0));
  return { ...row, monthlyCut, skipped: slips.filter((slip) => !askedIn(slip)).map(({ month }) => month) };
}

/** What finished runs have said was too much, whether it is taken already or not. */
export const bookedOf = (rows: readonly DebtRow[]): Booked[] =>
  rows.filter(({ kind }) => kind === 'OVERPAID').map(({ month, ownerOnly, parts, payments }) => ({
    month: month!, ownerOnly, parts: parts as LinePart[], givenUp: addUp(payments.filter(({ how }) => how === 'GIVEN_UP').map(({ amount }) => amount)),
  }));

type LeftOver = { month: Date; amount: Prisma.Decimal } & ({ kind: 'OTHER'; componentId: string } | { kind: 'OVERPAID'; parts: LinePart[] });
/**
 * What the payslips of one person in a run leave to later ones once the run is finished: deductions that did not fit, and pay that was
 * too much, which is stored whole, also when these payslips take some of it. A rest of an earlier run stays in its own row.
 */
export function leftOverOf(slips: readonly { month: Date; lines: readonly { componentId: string | null; detail: unknown }[] }[]): LeftOver[] {
  const cuts = slips.flatMap(({ month, lines }) => lines.flatMap(({ componentId, detail }): LeftOver[] => {
    const from = detail as LineDetail | null;
    return from?.of === 'CUT' ? [{ kind: 'OTHER', month, componentId: componentId!, amount: new Prisma.Decimal(from.left) }] : [];
  }));
  const found = new Map<string, LeftOver>();
  // The first payslip with it has all of it.
  for (const { detail } of slips.flatMap(({ lines }) => lines)) {
    const from = detail as LineDetail | null;
    if (from?.of === 'OVERPAID' && from.found && !found.has(from.month)) found.set(from.month, { kind: 'OVERPAID', month: monthStart(from.month), parts: from.parts, amount: new Prisma.Decimal(from.open) });
  }
  return [...cuts, ...found.values()];
}

/** What is still open of the deductions that earlier months left over. */
export function stillOwed(owed: readonly (Pick<HrOwed, 'id' | 'month' | 'componentId' | 'amount'> & Partial<Pick<DebtRow, 'payments'>>)[], payslips: readonly (Pick<FinishedPayslip, 'lines'> & Partial<FinishedPayslip>)[]): Owed[] {
  return owed.flatMap((one) => {
    const { id, month, componentId } = one;
    const open = openOf(one, payslips);
    return open.gt(0) ? [{ id, month: month!, componentId: componentId!, open }] : [];
  });
}
