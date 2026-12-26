import { type Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';

type Db = Pick<Prisma.TransactionClient, 'payslip' | 'payrollRun'>;
const NOT_HIDDEN = { payHiddenAt: null } satisfies Prisma.EmployeeWhereInput;
const isOwner = ({ role }: Pick<RequestUser, 'role'>) => role === RoleName.OWNER;

/**
 * The runs of the new payroll in which every payslip is hidden from everybody but the Owner. For them such a run does not exist, like one of
 * the Owner's. A monthly draft is still there, because calculating it gives up whoever is hidden. A leaver or an extra run goes by who was put
 * into it, also without a payslip and as a draft. `which`: only these runs.
 */
export async function runsOnlyOwnerSees(db: Db, which: Prisma.PayrollRunWhereInput): Promise<Set<string>> {
  const [others, withHidden] = await Promise.all([ofHiddenAlone(db, which), monthlyWithHidden(db, which)]);
  if (!withHidden.length) return others;
  const seen = await db.payslip.groupBy({ by: ['runId'], where: { runId: { in: withHidden.map(({ runId }) => runId) }, employee: NOT_HIDDEN } });
  const isSeen = new Set(seen.map(({ runId }) => runId));
  return new Set([...others, ...withHidden.map(({ runId }) => runId).filter((id) => !isSeen.has(id))]);
}
const monthlyWithHidden = (db: Db, which: Prisma.PayrollRunWhereInput) =>
  db.payslip.groupBy({ by: ['runId'], where: { run: { AND: [which, { method: 'FULL', type: 'MONTHLY', ownerOnly: false, status: { not: 'DRAFT' } }] }, employee: { payHiddenAt: { not: null } } } });
async function ofHiddenAlone(db: Db, which: Prisma.PayrollRunWhereInput): Promise<Set<string>> {
  const runs = await db.payrollRun.findMany({ where: { AND: [which, { type: { not: 'MONTHLY' }, ownerOnly: false, people: { some: {}, every: { employee: { payHiddenAt: { not: null } } } } }] }, select: { id: true } });
  return new Set(runs.map(({ id }) => id));
}

/** Those that do not exist for this person. */
export const runsNotThere = async (db: Db, user: Pick<RequestUser, 'role'>, which: Prisma.PayrollRunWhereInput): Promise<Set<string>> =>
  (isOwner(user) ? new Set<string>() : runsOnlyOwnerSees(db, which));

/** The payslips that somebody may see: those of an Owner's run and of people whose pay is hidden are the Owner's alone. */
export const seenPayslips = (user: Pick<RequestUser, 'role'>): Prisma.PayslipWhereInput => (isOwner(user) ? {} : { run: { ownerOnly: false }, employee: NOT_HIDDEN });
/** And those that only the Owner sees. */
export const ownersPayslips: Prisma.PayslipWhereInput = { OR: [{ run: { ownerOnly: true } }, { employee: { payHiddenAt: { not: null } } }] };

/** The same for payslips that were given out. */
export const seenVersions = (user: Pick<RequestUser, 'role'>): Prisma.PayslipVersionWhereInput => (isOwner(user) ? {} : { ownerOnly: false, employee: NOT_HIDDEN });
