import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, MembershipStatus, type Prisma, RoleName } from '@prisma/client';
import { lastUsedCompanyId, NOT_STAFF } from '../../common/auth/company-members';
import { endSessionsIn } from '../../common/auth/company-sessions';
import { NO_HR_MARKS, NOT_FOR_HR, withHrMarks } from '../../common/auth/hr-marks';
import { HrOffice, hrRefusal } from '../../common/auth/hr-office.service';
import { NO_EMAIL } from '../../common/auth/no-email';
import { describeProblem, lockPlace, LOGIN_PROOF, loginProblem, placeIn, type Place } from '../../common/auth/pay-logins';
import { holdsPermission, OWNER_GRANTED_PERMISSIONS } from '../../common/auth/permission-catalog';
import { resolveRolePermissions } from '../../common/auth/role-permissions';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type RightsAction } from '../employees/hr-history';
import { pickAgain } from '../hr-leave/request-moves';

/** To whom the Owner can give the sight of salaries beside the role. A role of the company that has it needs no yes. */
const MAY_SEE_SALARIES: ReadonlySet<RoleName> = new Set([RoleName.ADMIN, RoleName.ACCOUNTANT]);
const STAFF_AND_PAY = ['employee:write', ...OWNER_GRANTED_PERMISSIONS] as const;

const notForRole = (message: string) => new BadRequestException({ message, code: 'HR_NOT_FOR_ROLE' });

type Marks = { isHr?: boolean; seesPay?: boolean | null };
/** The login ends here: without HR it opens nothing. */
const LEAVES = 'LEAVES';

/** Who works for HR and who sees salaries is the Owner's to decide, with the switch on or off. */
export function companyOfOwner(actor: RequestUser): string {
  if (actor.role !== RoleName.OWNER) throw hrRefusal('OWNER_ONLY', 'Only the organisation owner decides who works for HR and who sees salaries.');
  return requireCompanyId(actor);
}

export const hrNotAvailable = () => new ForbiddenException({ message: 'The HR role is not switched on for your company yet.', code: 'HR_NOT_AVAILABLE' });

/**
 * The Owner gives and takes the HR role, and says yes or no to salaries for one login. Rights are worked out again on
 * every request, so a change counts from the next one. Taking away always works; giving needs a login that is proven to
 * be the person's own, which the door of the HR pages asks again on every visit (pay-logins.ts).
 */
@Injectable()
export class HrRolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly office: HrOffice,
    private readonly audit: AuditService,
  ) {}

  async list(actor: RequestUser) {
    const companyId = companyOfOwner(actor);
    const [available, memberships, roles] = await Promise.all([
      this.office.isOnIn(companyId),
      // A person's account belongs to no company, so it is read with system access, for this company's people only.
      TenantContext.runWithSystemAccess(() =>
        this.prisma.companyMembership.findMany({
          where: { companyId, status: { not: MembershipStatus.REMOVED }, OR: [{ role: NOT_STAFF }, { isHr: true }, { user: { NOT: NO_EMAIL } }] },
          orderBy: { joinedAt: 'asc' },
          select: { userId: true, status: true, isHr: true, seesPay: true, role: true, ownEmployee: { select: { id: true, name: true } }, user: { select: { name: true, isActive: true, ...LOGIN_PROOF } } },
        }),
      ),
      this.prisma.role.findMany({ where: { name: { notIn: [RoleName.OWNER, RoleName.STAFF] } }, orderBy: { name: 'asc' } }),
    ]);
    const rightsOf = new Map(await Promise.all([...roles, ...memberships.map(({ role }) => role)].map(async (role) => [role.name, await resolveRolePermissions(this.prisma, companyId, role)] as const)));
    const employees = await this.prisma.employee.findMany({ where: { companyId, userId: { in: memberships.map(({ userId }) => userId) } }, select: { id: true, name: true, userId: true } });
    const employeeOf = new Map(employees.map(({ userId, ...employee }) => [userId, employee]));
    return {
      available,
      people: memberships.map(({ userId, status, isHr, seesPay, role, ownEmployee, user }) => {
        const ofRole = rightsOf.get(role.name)!;
        const rights = withHrMarks(ofRole, { isHr, seesPay });
        const isOwner = role.name === RoleName.OWNER;
        const problem = isOwner ? null : loginProblem(user);
        return {
          userId, name: user.name, email: user.email, role: role.name, active: user.isActive && status === MembershipStatus.ACTIVE,
          isHr,
          seesSalaries: isOwner || holdsPermission(rights, 'payroll:read'),
          seesBankNumbers: isOwner || holdsPermission(rights, 'employee:private'),
          /** Whether the role alone says so, or the Owner said yes or no for this login. */
          salaryRule: seesPay === null ? ('ROLE' as const) : seesPay ? ('YES' as const) : ('NO' as const),
          canBeHr: !NOT_FOR_HR.has(role.name),
          canSeeSalaries: !isOwner && (MAY_SEE_SALARIES.has(role.name) || holdsPermission(ofRole, 'payroll:read')),
          /** What is missing before HR or salaries can be given; it also shows an Accountant whose login is not proven. */
          problem: problem && describeProblem(problem),
          /** Without a staff record nobody can tell which record is the person's own. */
          employee: ownEmployee ?? employeeOf.get(userId) ?? null,
        };
      }),
      roles: roles
        .map(({ name }) => ({ name, rights: STAFF_AND_PAY.filter((permission) => holdsPermission(rightsOf.get(name)!, permission)) }))
        .filter(({ rights }) => rights.length > 0),
    };
  }

  give(actor: RequestUser, userId: string) {
    return this.change(actor, userId, 'HR_GIVEN', async (place, tx) => {
      if (NOT_FOR_HR.has(place.role.name)) throw notForRole('Somebody with this role cannot work for HR.');
      if (place.isHr) return null;
      await this.assertMayGive(actor, place, tx, userId);
      return { isHr: true };
    });
  }

  take(actor: RequestUser, userId: string) {
    return this.change(actor, userId, 'HR_TAKEN', async (place, tx) => {
      if (!place.isHr) return null;
      if (place.role.name !== RoleName.STAFF) return { isHr: false };
      // With a login for the HR app they stay staff. Without one they worked for HR alone.
      const inTheApp = await tx.staffLogin.findFirst({ where: { companyId: companyOfOwner(actor), userId }, select: { id: true } });
      return inTheApp ? { isHr: false } : LEAVES;
    });
  }

  allowSalaries(actor: RequestUser, userId: string) {
    return this.change(actor, userId, 'SALARIES_ALLOWED', async (place, tx) => {
      // When the role says yes, the Owner's no only has to go.
      const next = holdsPermission(await resolveRolePermissions(tx, companyOfOwner(actor), place.role), 'payroll:read') ? null : true;
      if (next && !MAY_SEE_SALARIES.has(place.role.name)) throw notForRole('Only an Admin or an Accountant can be let to see salaries. Give the HR role instead.');
      if (place.seesPay === next) return null;
      await this.assertMayGive(actor, place, tx, userId);
      return { seesPay: next };
    });
  }

  refuseSalaries(actor: RequestUser, userId: string) {
    return this.change(actor, userId, 'SALARIES_REFUSED', async (place) => {
      if (place.role.name === RoleName.OWNER) throw notForRole('The Owner always sees salaries.');
      if (place.isHr) throw new ConflictException({ message: 'Somebody who works for HR sees salaries. Take the HR role away first.', code: 'HR_SEES_SALARIES' });
      return place.seesPay === false ? null : { seesPay: false };
    });
  }

  private async assertMayGive(actor: RequestUser, place: Place, tx: Prisma.TransactionClient, userId: string) {
    if (!(await this.office.isOnIn(companyOfOwner(actor)))) throw hrNotAvailable();
    const login = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { isActive: true, ...LOGIN_PROOF } });
    if (!login.isActive || place.status !== MembershipStatus.ACTIVE) throw new ConflictException('This login is paused. Reactivate it on the Users page first.');
    // The door would refuse too, but then the Owner thinks it is done.
    const problem = loginProblem(login);
    if (problem) throw new ConflictException(describeProblem(problem));
  }

  /** `decide` says what to write, or null when it is so already. In the history and the audit log before it counts. */
  private async change(actor: RequestUser, userId: string, action: RightsAction, decide: (place: Place, tx: Prisma.TransactionClient) => Promise<Marks | typeof LEAVES | null>) {
    const companyId = companyOfOwner(actor);
    await TenantContext.runWithSystemAccess(async () => {
      const lastUsedHere = (await lastUsedCompanyId(this.prisma, userId)) === companyId;
      await this.prisma.$transaction(async (tx) => {
        await lockPlace(tx, companyId, userId);
        const place = await placeIn(tx, companyId, userId);
        if (!place || place.status === MembershipStatus.REMOVED) throw new NotFoundException('This person does not work in your company.');
        const marks = await decide(place, tx);
        if (!marks) return;
        const leaves = marks === LEAVES;
        await tx.companyMembership.update({ where: { userId_companyId: { userId, companyId } }, data: leaves ? { status: MembershipStatus.REMOVED, removedAt: new Date(), ...NO_HR_MARKS } : marks });
        if (leaves) {
          await endSessionsIn(tx, userId, companyId, lastUsedHere);
          await pickAgain(tx, companyId, { approverId: userId });
        }
        await recordHrChange(tx, actor, { action, changes: [{ field: 'userId', to: userId }] });
        await this.audit.logRequired({ companyId, userId: actor.id, action: AuditAction.UPDATE, entityType: 'HR_ROLE', entityId: userId, newValues: { event: action } });
      });
    });
    return { ok: true as const };
  }
}
