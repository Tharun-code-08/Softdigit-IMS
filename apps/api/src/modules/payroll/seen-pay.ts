import { type Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';

const NOT_HIDDEN = { payHiddenAt: null } satisfies Prisma.EmployeeWhereInput;
const isOwner = ({ role }: Pick<RequestUser, 'role'>) => role === RoleName.OWNER;

/**
 * The runs of the new payroll in which every payslip is hidden from everybody but the Owner. For them such a run does not exist, like one of
 * the Owner's. A draft is still there, because calculating it gives up whoever is hidden. `which`: only these runs.
 */
export async function runsOnlyOwnerSees(db: Pick<Prisma.TransactionClient, 'payslip'>, which: Prisma.PayrollRunWhereInput): Promise<Set<string>> {
  const withHidden = await db.payslip.groupBy({ by: ['runId'], where: { run: { AND: [which, { method: 'FULL', ownerOnly: false, status: { not: 'DRAFT' } }] }, employee: { payHiddenAt: { not: null } } } });
  if (!withHidden.length) return new Set();
  const seen = await db.payslip.groupBy({ by: ['runId'], where: { runId: { in: withHidden.map(({ runId }) => runId) }, employee: NOT_HIDDEN } });
  const isSeen = new Set(seen.map(({ runId }) => runId));
  return new Set(withHidden.map(({ runId }) => runId).filter((id) => !isSeen.has(id)));
}

/** Those that do not exist for this person. */
export const runsNotThere = async (db: Pick<Prisma.TransactionClient, 'payslip'>, user: Pick<RequestUser, 'role'>, which: Prisma.PayrollRunWhereInput): Promise<Set<string>> =>
  (isOwner(user) ? new Set<string>() : runsOnlyOwnerSees(db, which));

/** The payslips that somebody may see: those of an Owner's run and of people whose pay is hidden are the Owner's alone. */
export const seenPayslips = (user: Pick<RequestUser, 'role'>): Prisma.PayslipWhereInput => (isOwner(user) ? {} : { run: { ownerOnly: false }, employee: NOT_HIDDEN });
/** And those that only the Owner sees. */
export const ownersPayslips: Prisma.PayslipWhereInput = { OR: [{ run: { ownerOnly: true } }, { employee: { payHiddenAt: { not: null } } }] };

/** The same for payslips that were given out. */
export const seenVersions = (user: Pick<RequestUser, 'role'>): Prisma.PayslipVersionWhereInput => (isOwner(user) ? {} : { ownerOnly: false, employee: NOT_HIDDEN });
