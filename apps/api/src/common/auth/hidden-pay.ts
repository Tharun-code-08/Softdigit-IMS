import { ForbiddenException } from '@nestjs/common';
import { type Prisma, RoleName } from '@prisma/client';
import { NO_HR_CODE } from './staff-login';
import { endHrCodeSessions } from './company-sessions';

/**
 * The Owner can hide a person's pay. Then nobody else sees or changes their pay and bank details, or gets into their
 * login. This counts with the HR switch on or off, so it asks the role and nothing else.
 */
type Asking = { role: RoleName };
/** Required, not optional: a query that forgets to read it must not look like "not hidden". */
type MayBeHidden = { payHiddenAt: Date | null };

export class PayHidden extends ForbiddenException {
  constructor(message = 'Only the Owner sees and changes the pay, bank details, mobile number and login of this person.') {
    super({ message, code: 'PAY_HIDDEN' });
  }
}

export const isPayHiddenFrom = (user: Asking, employee: MayBeHidden): boolean => employee.payHiddenAt !== null && user.role !== RoleName.OWNER;

export function assertPayShown(user: Asking, employee: MayBeHidden): void {
  if (isPayHiddenFrom(user, employee)) throw new PayHidden();
}

/** The staff records a login stands for: linked to it, or joined with it and taken off the record since. */
const recordsOf = (companyId: string, userId: string) => ({ companyId, OR: [{ userId }, { staffLogin: { userId } }] }) satisfies Prisma.EmployeeWhereInput;

type EmployeeDb = Pick<Prisma.TransactionClient, 'employee'>;

export const isHiddenLogin = async (db: EmployeeDb, companyId: string, userId: string): Promise<boolean> =>
  (await db.employee.count({ where: { ...recordsOf(companyId, userId), payHiddenAt: { not: null } } })) > 0;

/**
 * For a login: whoever sets its password, email, role, number or code gets in as the person. Asked besides the record at
 * hand, because a login can have joined on one record and be linked to another.
 */
export async function assertNotHiddenLogin(db: EmployeeDb, user: Asking, companyId: string, userId: string): Promise<void> {
  if (user.role !== RoleName.OWNER && (await isHiddenLogin(db, companyId, userId))) throw new PayHidden();
}

/**
 * Ends what somebody in HR may hold: a code, and sign-ins that began with one, whichever login the person has or had. The
 * person signs in again with their number.
 */
export async function endCodeSignIns(tx: Prisma.TransactionClient, companyId: string, employeeId: string, userId: string | null): Promise<void> {
  const login = await tx.staffLogin.findFirst({ where: { companyId, employeeId }, select: { userId: true } });
  const logins = [...new Set([userId, login?.userId])].filter((id): id is string => !!id);
  await tx.staffLogin.updateMany({ where: { companyId, OR: [{ employeeId }, { userId: { in: logins } }] }, data: NO_HR_CODE });
  for (const id of logins) await endHrCodeSessions(tx, id);
}

/** Cancels an invitation nobody has used, unless `exceptBy` sent it. Returns whether there was one. */
export async function cancelOpenInvitation(tx: Prisma.TransactionClient, companyId: string, employeeId: string, exceptBy?: string): Promise<boolean> {
  const { count } = await tx.staffLogin.deleteMany({ where: { companyId, employeeId, joinedAt: null, ...(exceptBy ? { NOT: { invitedById: exceptBy } } : {}) } });
  return count > 0;
}
