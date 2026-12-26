import { type Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';

const NOT_HIDDEN = { payHiddenAt: null } satisfies Prisma.EmployeeWhereInput;
const isOwner = ({ role }: Pick<RequestUser, 'role'>) => role === RoleName.OWNER;

/** The payslips that somebody may see: those of an Owner's run and of people whose pay is hidden are the Owner's alone. */
export const seenPayslips = (user: Pick<RequestUser, 'role'>): Prisma.PayslipWhereInput => (isOwner(user) ? {} : { run: { ownerOnly: false }, employee: NOT_HIDDEN });
/** And those that only the Owner sees. */
export const ownersPayslips: Prisma.PayslipWhereInput = { OR: [{ run: { ownerOnly: true } }, { employee: { payHiddenAt: { not: null } } }] };

/** The same for payslips that were given out. */
export const seenVersions = (user: Pick<RequestUser, 'role'>): Prisma.PayslipVersionWhereInput => (isOwner(user) ? {} : { ownerOnly: false, employee: NOT_HIDDEN });
