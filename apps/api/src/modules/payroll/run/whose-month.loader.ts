import type { Prisma } from '@prisma/client';
import { payMonth } from '../month-pay';
import { finishedMonths } from '../finished-months';
import { groupBy } from '../run-staff';
import { forMonthOf, heldMonths } from './held';
import { isLastWay, type WhoseMonth } from './whose-month';

/** The months for which the Owner's own drafts hold each person, by their id: with the pay of the month, or with a payslip without lines that keeps the place. */
export async function monthsInOwnersDrafts(db: Pick<Prisma.TransactionClient, 'payslip'>, companyId: string, which: Prisma.PayslipWhereInput): Promise<Map<string, Date[]>> {
  const payslips = await db.payslip.findMany({
    where: { companyId, run: { type: 'MONTHLY', ownerOnly: true, status: 'DRAFT' }, OR: [{ lines: { none: {} } }, { lines: { some: { source: 'PAY' } } }], AND: [which] },
    select: { employeeId: true, forYear: true, forMonth: true },
  });
  return new Map([...groupBy(payslips, ({ employeeId }) => employeeId)].map(([id, ofPerson]) => [id, ofPerson.map(({ forYear, forMonth }) => payMonth(forYear, forMonth).start)]));
}

/** What decides whose a month is, as it is stored now, in as many queries for 200 people as for one. */
export async function loadWhose(db: Pick<Prisma.TransactionClient, 'payslip' | 'payrollRun'>, companyId: string, month: Date): Promise<(person: { id: string; payHiddenAt: Date | null }) => WhoseMonth> {
  const [held, finished, drafted] = await Promise.all([
    heldMonths(db, companyId, forMonthOf(month)),
    finishedMonths(db, companyId),
    monthsInOwnersDrafts(db, companyId, forMonthOf(month)),
  ]);
  const isHrFinished = finished.some((one) => one.getTime() === month.getTime());
  return ({ id, payHiddenAt }) => {
    const isHidden = payHiddenAt !== null;
    return { isHidden, taken: held.get(id)?.[0], isLastWay: isLastWay({ isHidden, inOwnersDraft: drafted.has(id), isHrFinished }) };
  };
}
