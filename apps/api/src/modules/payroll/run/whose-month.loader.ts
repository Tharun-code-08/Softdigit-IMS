import type { Prisma } from '@prisma/client';
import { payMonth } from '../month-pay';
import { groupBy } from '../run-staff';

/** The months for which the Owner's own drafts hold each person, by their id: with the pay of the month, or with a payslip without lines that keeps the place. */
export async function monthsInOwnersDrafts(db: Pick<Prisma.TransactionClient, 'payslip'>, companyId: string, which: Prisma.PayslipWhereInput): Promise<Map<string, Date[]>> {
  const payslips = await db.payslip.findMany({
    where: { companyId, run: { type: 'MONTHLY', ownerOnly: true, status: 'DRAFT' }, OR: [{ lines: { none: {} } }, { lines: { some: { source: 'PAY' } } }], AND: [which] },
    select: { employeeId: true, forYear: true, forMonth: true },
  });
  return new Map([...groupBy(payslips, ({ employeeId }) => employeeId)].map(([id, ofPerson]) => [id, ofPerson.map(({ forYear, forMonth }) => payMonth(forYear, forMonth).start)]));
}
