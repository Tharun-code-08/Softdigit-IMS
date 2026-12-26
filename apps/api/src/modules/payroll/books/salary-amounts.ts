import { type PayrollRun, type PayslipLineKind, Prisma, type SalaryComponentType } from '@prisma/client';
import { type Amount, type Chosen, COMPANY_COST, type PayrollLine, rowOf, type SalaryAmount } from '../../../common/ledger-port/payroll-port';
import { sum } from '../month/month-lines';
import { payMonth } from '../month-pay';
import { type ShopDays, splitByDays, splitByParts } from './shop-days';

/** What the payslips of a run mean for the books. No database here. */

/** Every kind of line that has a place in the books, also before the first payslip can have it. */
export type BookedKind = PayslipLineKind | 'ARREARS' | 'OVERPAID' | 'ADVANCE' | 'LEAVE_PAID_OUT' | 'NOTICE_PAY' | 'GRATUITY' | 'PROFESSIONAL_TAX' | 'WELFARE_FUND';
export const LINE_OF: Record<BookedKind, PayrollLine> = {
  BASIC: 'SALARIES', DEARNESS: 'SALARIES', HOUSE_RENT: 'SALARIES', TRAVEL: 'SALARIES', COMMISSION: 'SALARIES', BONUS: 'SALARIES', SPECIAL: 'SALARIES', OTHER: 'SALARIES', BILL_REFUND: 'SALARIES',
  EXTRA_TIME: 'EXTRA_TIME', HOLIDAY_WORK: 'HOLIDAY_WORK', ARREARS_BY_HAND: 'ARREARS_BY_HAND', LEAVE_PAID_OUT: 'LEAVE_PAID_OUT', NOTICE_PAY: 'NOTICE_PAY', GRATUITY: 'GRATUITY',
  // Pay that was too high is taken off what it cost, because no claim was booked when it was found.
  ARREARS: 'SALARIES', OVERPAID: 'SALARIES',
  PF: 'PF', PF_MISSED: 'PF', ESI: 'ESI', PROFESSIONAL_TAX: 'PROFESSIONAL_TAX', WELFARE_FUND: 'WELFARE_FUND', INCOME_TAX: 'INCOME_TAX', ADVANCE: 'ADVANCES',
  DAMAGE: 'OTHER_DEDUCTIONS', HOUSING: 'OTHER_DEDUCTIONS', AMENITY: 'OTHER_DEDUCTIONS', WELFARE_LOAN: 'OTHER_DEDUCTIONS', COOPERATIVE: 'OTHER_DEDUCTIONS', UNION: 'OTHER_DEDUCTIONS', COURT_ORDER: 'OTHER_DEDUCTIONS',
};
/** The rows below which each pay part has its own. */
const WITH_PARTS: readonly PayrollLine[] = ['SALARIES', 'OTHER_DEDUCTIONS'];

export type BookedLine = { kind: BookedKind; type: SalaryComponentType; componentId: string | null; amount: Prisma.Decimal; detail: unknown };
/** `company`: what the company pays on top. `pf`: with pension, insurance, and what it pays of an earlier month. */
export type BookedSlip = { employeeId: string; net: Prisma.Decimal; lines: BookedLine[]; company: { pf: Prisma.Decimal; esi: Prisma.Decimal; welfareFund: Prisma.Decimal }; shopDays: ShopDays };

const isThere = ({ amount }: Pick<Amount, 'amount'>) => !amount.isZero();

/** Arrears and pay that was too high say of which parts they are. */
function byPart({ kind, componentId, amount, detail }: BookedLine): { componentId: string | null; amount: Prisma.Decimal }[] {
  if (kind !== 'ARREARS' && kind !== 'OVERPAID') return [{ componentId: WITH_PARTS.includes(LINE_OF[kind]) ? componentId : null, amount }];
  const parts = (detail as { parts?: { componentId: string | null; amount: string }[] } | null)?.parts ?? [];
  return splitByParts(amount, parts.map((part) => ({ componentId: part.componentId, amount: new Prisma.Decimal(part.amount) })));
}

/** The amounts of one payslip at each shop. What is paid out at a shop is what is left there, and all of it together is the net of the payslip. */
export function salaryAmounts({ employeeId, net, lines, company, shopDays }: BookedSlip): SalaryAmount[] {
  const split = <Of extends SalaryAmount['of'], Line extends PayrollLine>(of: Of, line: Line, partId: string | null, amount: Prisma.Decimal) => splitByDays(amount, shopDays).map((piece) => ({ of, line, partId, ...piece }));
  const ofLines = lines.flatMap((line) => byPart(line).flatMap(({ componentId, amount }) => split(line.type, LINE_OF[line.kind], componentId, amount)));
  const paidOut = shopDays.map(({ shopId }) => {
    const here = (of: SalaryComponentType) => sum(ofLines.filter((piece) => piece.of === of && piece.shopId === shopId).map(({ amount }) => amount));
    return { of: 'NET' as const, line: 'NET_SALARY' as const, partId: null, shopId, amount: here('EARNING').minus(here('DEDUCTION')) };
  });
  // Not a rest that always fits, but the number that the person gets.
  if (!sum(paidOut.map(({ amount }) => amount)).eq(net)) throw new Error(`The payslip of ${employeeId} does not add up`);
  const onTop = [...split('COMPANY', 'PF', null, company.pf), ...split('COMPANY', 'ESI', null, company.esi), ...split('COMPANY', 'WELFARE_FUND', null, company.welfareFund)];
  return [...ofLines, ...paidOut, ...onTop].filter(isThere);
}

/** The admin charge for PF is of the company and of nobody in it. */
export const adminAmount = (pfAdmin: Prisma.Decimal, shopId: string): SalaryAmount[] => [{ of: 'COMPANY' as const, line: 'PF' as const, partId: null, shopId, amount: pfAdmin }].filter(isThere);

/** Every row that needs an account. */
export function rowsOf(amounts: readonly SalaryAmount[], parts: Chosen['parts']): (PayrollLine | string)[] {
  return [...new Set(amounts.flatMap((one) => [rowOf(one, parts), ...(one.of === 'COMPANY' ? [COMPANY_COST[one.line]] : [])]))];
}

/** What a payment of this person clears, at each shop as the approval owed it. `slips`: all of the person in the run, the newest month last. `shopId`: where the line of the bank stands. */
export function paymentAmounts(slips: readonly BookedSlip[], paid: Prisma.Decimal): { amounts: Amount[]; shopId: string } {
  const amounts = slips.flatMap(salaryAmounts).filter(({ of }) => of === 'NET').map(({ line, partId, shopId, amount }) => ({ line, partId, shopId, amount }));
  if (!sum(amounts.map(({ amount }) => amount)).eq(paid)) throw new Error('A payment is not the net of its payslips');
  return { amounts, shopId: slips.at(-1)!.shopDays.at(-1)!.shopId };
}

/** The day of the entry: the last of the salary month, or for somebody who leaves the last working day. It can lie after today. */
export function entryDay({ type, periodYear, periodMonth, lastDay }: Pick<PayrollRun, 'type' | 'periodYear' | 'periodMonth'> & { lastDay?: Date | null }): Date {
  if (type !== 'LEAVER') return payMonth(periodYear, periodMonth).end;
  if (!lastDay) throw new Error('A leaver run has no last day');
  return lastDay;
}

const isBooked = (slip: BookedSlip) => salaryAmounts(slip).length > 0;
/** The people of whom something stands in the entry. */
export const bookedPeople = (slips: readonly BookedSlip[]): Set<string> => new Set(slips.filter(isBooked).map(({ employeeId }) => employeeId));

/**
 * Whose pay can be read in the books although no name stands there: the only person of the run, else everybody who is the only one in some
 * shop. People, not payslips. Somebody with nothing to enter hides nobody.
 */
export function standsAlone(slips: readonly BookedSlip[]): string[] {
  const people = bookedPeople(slips);
  if (people.size === 1) return [...people];
  const inShop = new Map<string, Set<string>>();
  for (const { employeeId, shopDays } of slips.filter(isBooked)) for (const { shopId } of shopDays) inShop.set(shopId, (inShop.get(shopId) ?? new Set()).add(employeeId));
  const alone = new Set([...inShop.values()].filter(({ size }) => size === 1).flatMap((ids) => [...ids]));
  return [...people].filter((id) => alone.has(id));
}
