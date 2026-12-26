import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, EmployeeStatus, MembershipStatus, Prisma, RoleName, StaffPhoneState } from '@prisma/client';
import * as QRCode from 'qrcode';
import { NO_HR_MARKS } from '../../common/auth/hr-marks';
import { assertNotHiddenLogin, assertPayShown, isPayHiddenFrom, PayHidden } from '../../common/auth/hidden-pay';
import { HrOffice } from '../../common/auth/hr-office.service';
import { lastUsedCompanyId } from '../../common/auth/company-members';
import { endSessionsIn } from '../../common/auth/company-sessions';
import { NO_EMAIL } from '../../common/auth/no-email';
import { assertMayTouchLogin, lockPlace } from '../../common/auth/pay-logins';
import { lockEmployee } from '../../common/auth/staff-phones';
import { HR_CODE_TTL_MS, INVITATION_TTL_MS, NO_HR_CODE, hashHrCode, hrCodeQrText, indianMobile, newHrCode } from '../../common/auth/staff-login';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StaffJoinService } from '../auth/staff-join.service';
import { SubscriptionService } from '../billing/subscription.service';
import { recordLoginEvent, type LoginAction } from '../employees/hr-history';
import { unlinkLogin } from '../employees/link-login';
import { pickAgain } from '../hr-leave/request-moves';
import { numberProblem, numbersUsedTwice, type NumberProblem } from './phone-numbers';
import type { ListStaffLoginsDto } from './staff-logins.dto';

/** OTHER_LOGIN: the employee uses a paid login of the company. */
export type StaffLoginState = 'NOT_INVITED' | 'INVITED' | 'EXPIRED' | 'JOINED' | 'BLOCKED' | 'OTHER_LOGIN';
export type StaffLoginProblem = NumberProblem | 'BIRTH_DATE_MISSING';
/** Somebody uses the HR app with it; the website shows the phones of these logins. */
const HAS_LOGIN: ReadonlySet<StaffLoginState> = new Set(['JOINED', 'BLOCKED', 'OTHER_LOGIN']);
type NotInvited = NumberProblem | 'NOT_FOUND' | 'LEFT' | 'NUMBER_IN_USE' | 'JOINED' | 'BLOCKED' | 'OTHER_LOGIN' | 'OWNER_ONLY' | 'OWN_RECORD' | 'WORKS_FOR_HR' | 'PAY_HIDDEN' | 'FAILED';

const REASONS: Record<NotInvited, string> = {
  NOT_FOUND: 'Employee not found.',
  LEFT: 'This employee has left.',
  NUMBER_MISSING: 'Add the mobile number first.',
  NUMBER_WRONG: 'The mobile number is not a valid Indian mobile number.',
  NUMBER_USED_TWICE: 'Another employee has the same mobile number. One number opens one login.',
  NUMBER_IN_USE: 'This mobile number already opens the login of another employee. Reset that login first if the number changed hands.',
  JOINED: 'This person has already joined. Reset the login if the wrong person got it.',
  BLOCKED: 'This login is blocked. Unblock it instead.',
  OTHER_LOGIN: 'This employee already uses another login of the company.',
  OWNER_ONLY: 'The number opens a login that can see salaries. Only the Owner can change it.',
  OWN_RECORD: 'This is your own record. Only the Owner can invite you to the HR app.',
  WORKS_FOR_HR: 'This mobile number opens the login of somebody who works for HR. Take the HR role away from them first.',
  PAY_HIDDEN: 'Only the Owner can do this: it is about the login of somebody whose pay is hidden.',
  FAILED: 'That did not work. Try again.',
};
export type InviteResult = { employeeId: string; result: 'INVITED' | 'NUMBER_UPDATED' } | { employeeId: string; result: 'NOT_INVITED'; reason: NotInvited; message: string };

/** The login is more than one for the phone app, so it does not end with it. */
class WorksForHr extends ConflictException {
  constructor() {
    super('This person also works for HR with this login. Take the HR role away first.');
  }
}

const PAID_LOGIN = 'This person has a paid login. Change it on the Users page.';

const WORKING = { isActive: true, status: { not: EmployeeStatus.EXITED } } satisfies Prisma.EmployeeWhereInput;
const LOGIN_FIELDS = {
  id: true, phoneE164: true, userId: true, invitedAt: true, expiresAt: true, joinedAt: true,
  user: { select: { phoneE164: true } },
} satisfies Prisma.StaffLoginSelect;
const EMPLOYEE_FIELDS = {
  id: true, employeeCode: true, name: true, phone: true, dateOfBirth: true, isActive: true, status: true, userId: true, payHiddenAt: true,
  shop: { select: { id: true, shopName: true } },
  staffLogin: { select: LOGIN_FIELDS },
  staffPhones: { where: { state: StaffPhoneState.WAITING }, select: { id: true }, take: 1 },
} satisfies Prisma.EmployeeSelect;
type EmployeeRow = Prisma.EmployeeGetPayload<{ select: typeof EMPLOYEE_FIELDS }>;
type Membership = { status: MembershipStatus; role: { name: RoleName } };

/** The company of a signed-in person who manages logins and phones. */
export function companyOf(actor: RequestUser): string {
  // A key acts with its creator's role, and support looks through somebody's eyes: neither gives out logins.
  if (actor.apiKeyId || actor.supportSessionId) throw new ForbiddenException('Staff logins can be managed only by a signed-in person of the company.');
  return requireCompanyId(actor);
}

/**
 * HR's side of the HR app's logins: who is invited, joined or blocked, inviting by mobile number, and the one-time code
 * for when the SMS does not come. The person's side is StaffJoinService.
 */
@Injectable()
export class StaffLoginsService {
  private readonly logger = new Logger(StaffLoginsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly subscriptions: SubscriptionService,
    private readonly audit: AuditService,
    private readonly staffJoin: StaffJoinService,
    private readonly flags: FeatureFlagsService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** Whether this company can invite people yet. Off until the phone app can sign them in. */
  async available(actor: RequestUser): Promise<{ available: boolean }> {
    return { available: await this.flags.isEnabled(companyOf(actor), 'hr-app-logins') };
  }

  private async assertAvailable(actor: RequestUser) {
    if (!(await this.available(actor)).available) throw new ForbiddenException('The HR phone app is not switched on for your company yet.');
  }

  /**
   * Working employees with the state of their login, and what is missing before they can be invited. Asked for by id,
   * people who left are answered too: their login may still be open.
   */
  async list(actor: RequestUser, query: ListStaffLoginsDto) {
    const companyId = companyOf(actor);
    const take = clampTake(query.take);
    const search = query.search?.trim();
    const [rows, shared] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          companyId, ...(query.ids ? { id: { in: query.ids } } : WORKING),
          ...(query.shopId ? { shopId: query.shopId } : {}),
          ...(search ? { OR: (['name', 'employeeCode', 'phone'] as const).map((field) => ({ [field]: { contains: search, mode: 'insensitive' as const } })) } : {}),
        },
        select: EMPLOYEE_FIELDS,
        orderBy: { id: 'asc' },
        take: take + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      }),
      this.sharedNumbers(companyId),
    ]);
    const { items, meta } = buildMeta(rows, take);
    const memberships = await this.membershipsOf(companyId, items);
    return {
      data: items.map((employee) => {
        const login = employee.staffLogin;
        const state = stateOf(employee, memberships);
        const phoneProblem = numberProblem(employee.phone, shared);
        const problems: StaffLoginProblem[] = [...(phoneProblem ? [phoneProblem] : []), ...(employee.dateOfBirth ? [] : ['BIRTH_DATE_MISSING' as const])];
        return {
          employeeId: employee.id, employeeCode: employee.employeeCode, name: employee.name, phone: employee.phone, shop: employee.shop,
          state, problems, working: isWorking(employee),
          // HR changed the number after inviting: the invitation opens only with the old one, so it must be sent again.
          numberChanged: numberChanged(employee, state),
          invitedAt: login?.invitedAt ?? null,
          expiresAt: state === 'INVITED' || state === 'EXPIRED' ? login!.expiresAt : null,
          joinedAt: login?.joinedAt ?? null,
          // False after joining with HR's code, until the person signs in once with an SMS code.
          numberProven: Boolean(login?.user?.phoneE164),
          // A new phone nobody has approved yet.
          phoneWaiting: HAS_LOGIN.has(state) && employee.staffPhones.length > 0,
        };
      }),
      meta,
    };
  }

  /** How the login of each of these people stands. For counting only: `list` also says what is wrong. */
  async statesOf(companyId: string, employeeIds: string[]): Promise<Map<string, StaffLoginState>> {
    const employees = await this.prisma.employee.findMany({ where: { companyId, id: { in: employeeIds } }, select: EMPLOYEE_FIELDS });
    const memberships = await this.membershipsOf(companyId, employees);
    return new Map(employees.map((employee) => [employee.id, stateOf(employee, memberships)]));
  }

  async one(actor: RequestUser, employeeId: string) {
    const [row] = (await this.list(actor, { ids: [employeeId], take: 1 })).data;
    if (!row) throw new NotFoundException(REASONS.NOT_FOUND);
    return row;
  }

  /** Invites each person, or invites them again. One person's problem never stops the others. */
  async invite(actor: RequestUser, employeeIds: string[]): Promise<{ results: InviteResult[] }> {
    const companyId = companyOf(actor);
    await this.assertAvailable(actor);
    await this.subscriptions.assertUserLimit(companyId, undefined, RoleName.STAFF);
    const [employees, shared] = await Promise.all([
      this.prisma.employee.findMany({ where: { companyId, id: { in: employeeIds } }, select: EMPLOYEE_FIELDS }),
      this.sharedNumbers(companyId),
    ]);
    const memberships = await this.membershipsOf(companyId, employees);
    const byId = new Map(employees.map((e) => [e.id, e]));
    const results: InviteResult[] = [];
    for (const employeeId of employeeIds) {
      const employee = byId.get(employeeId);
      const outcome = employee ? await this.inviteOrSay(actor, companyId, employee, memberships, shared) : 'NOT_FOUND';
      results.push(
        outcome === 'INVITED' || outcome === 'NUMBER_UPDATED'
          ? { employeeId, result: outcome }
          : { employeeId, result: 'NOT_INVITED', reason: outcome, message: REASONS[outcome] },
      );
    }
    return { results };
  }

  /** A fault with one person must not hide who was invited before them. */
  private async inviteOrSay(...args: Parameters<StaffLoginsService['inviteOne']>): ReturnType<StaffLoginsService['inviteOne']> {
    try {
      return await this.inviteOne(...args);
    } catch (error) {
      this.logger.error(`Inviting employee ${args[2].id} failed: ${(error as Error).message}`);
      return 'FAILED';
    }
  }

  private async inviteOne(actor: RequestUser, companyId: string, employee: EmployeeRow, memberships: Map<string, Membership>, shared: Set<string>): Promise<NotInvited | 'INVITED' | 'NUMBER_UPDATED'> {
    if (!isWorking(employee)) return 'LEFT';
    if ((await this.hrOffice.rulesFor(actor)).isOwn(employee)) return 'OWN_RECORD';
    if (isPayHiddenFrom(actor, employee)) return 'PAY_HIDDEN';
    const state = stateOf(employee, memberships);
    if (state === 'BLOCKED' || state === 'OTHER_LOGIN') return state;
    const problem = numberProblem(employee.phone, shared);
    const phoneE164 = indianMobile(employee.phone);
    const login = employee.staffLogin;
    // Joined with HR's code and a wrong number: nobody proved it, so HR may correct it. A proven one is the person's own.
    const correcting = state === 'JOINED' && !login!.user?.phoneE164 && login!.phoneE164 !== phoneE164;
    if (state === 'JOINED' && !correcting) return 'JOINED';
    if (problem || !phoneE164) return problem ?? 'NUMBER_WRONG';

    const now = new Date();
    const invitation = { phoneE164, userId: null, joinedAt: null, joinedBy: null, invitedAt: now, expiresAt: new Date(now.getTime() + INVITATION_TTL_MS), invitedById: actor.id, ...NO_HR_CODE };
    try {
      await this.prisma.$transaction(async (tx) => {
        if (correcting) await assertMayTouchLogin(tx, actor, login!.userId);
        await this.freeNumber(tx, actor, companyId, phoneE164, employee.id);
        await this.assertStillShown(tx, actor, companyId, employee.id, login?.userId);
        // A login that was removed from the company, still on the employee record.
        if (state !== 'JOINED' && employee.userId) await unlinkLogin(tx, { companyId, employeeId: employee.id, userId: employee.userId });
        if (correcting) await tx.staffLogin.update({ where: { id: login!.id }, data: { phoneE164, ...NO_HR_CODE } });
        // The state is checked again in the write: the person may have joined in the meantime.
        else if (login) {
          const again = await tx.staffLogin.updateMany({ where: { id: login.id, joinedAt: login.joinedAt }, data: invitation });
          if (!again.count) throw new ConflictException(REASONS.JOINED);
        } else await tx.staffLogin.create({ data: { companyId, employeeId: employee.id, ...invitation } });
        await this.history(tx, actor, employee.id, correcting ? 'LOGIN_NUMBER_CORRECTED' : 'LOGIN_INVITED');
      });
    } catch (error) {
      if (error instanceof WorksForHr) return 'WORKS_FOR_HR';
      if (error instanceof PayHidden) return 'PAY_HIDDEN';
      if (error instanceof ConflictException) return 'JOINED';
      if (error instanceof ForbiddenException) return 'OWNER_ONLY';
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return 'NUMBER_IN_USE';
      throw error;
    }
    await this.record(actor, employee, correcting ? 'NUMBER_CORRECTED' : 'INVITED');
    return correcting ? 'NUMBER_UPDATED' : 'INVITED';
  }

  /**
   * A number somebody else in the company had: an old invitation gives it up, and so does the login of an employee who
   * has left (rehired under a new number, or a shop SIM handed on). A working employee's login keeps it.
   */
  private async freeNumber(tx: Prisma.TransactionClient, actor: RequestUser, companyId: string, phoneE164: string, forEmployeeId: string) {
    const old = await tx.staffLogin.findFirst({
      where: { companyId, phoneE164, employeeId: { not: forEmployeeId } },
      select: { id: true, employeeId: true, userId: true, employee: { select: { isActive: true, status: true } } },
    });
    if (!old || (old.userId && isWorking(old.employee))) return;
    // Taking the login off a hidden person's record would open it to changes on the Users page.
    if (old.userId) await this.assertStillShown(tx, actor, companyId, old.employeeId, old.userId);
    await assertMayTouchLogin(tx, actor, old.userId);
    if (old.userId) await this.release(tx, companyId, old.employeeId, old.userId);
    await tx.staffLogin.delete({ where: { id: old.id } });
    // The other person's history says why their invitation or login is gone.
    await this.history(tx, actor, old.employeeId, old.userId ? 'LOGIN_RESET' : 'LOGIN_INVITATION_CANCELLED');
  }

  /** Asked under the locks, as the Owner may be hiding pay in the same moment: about the record, and about its login. */
  private async assertStillShown(tx: Prisma.TransactionClient, actor: RequestUser, companyId: string, employeeId: string, userId: string | null | undefined) {
    const employee = await lockEmployee(tx, companyId, employeeId);
    if (employee) assertPayShown(actor, employee);
    if (!userId) return;
    await lockPlace(tx, companyId, userId);
    await assertNotHiddenLogin(tx, actor, companyId, userId);
  }

  /** Takes a staff login out of the company and off the employee. A paid login only leaves the employee record. */
  private async release(tx: Prisma.TransactionClient, companyId: string, employeeId: string, userId: string) {
    // First of all, as every change to the phones does: two of them at once wait for each other.
    await lockEmployee(tx, companyId, employeeId);
    const forHr = await tx.companyMembership.count({ where: { companyId, userId, isHr: true, status: { not: MembershipStatus.REMOVED }, role: { name: RoleName.STAFF } } });
    if (forHr) throw new WorksForHr();
    // The number goes with it when this was the login's only place: whoever has the number now gets a login of their own,
    // and never the old one with its two-step. A login that works elsewhere, or has an email, is the person's own.
    const elsewhere = await TenantContext.runWithSystemAccess(() =>
      this.prisma.companyMembership.count({ where: { userId, companyId: { not: companyId }, status: { not: MembershipStatus.REMOVED } } }),
    );
    if (!elsewhere) await tx.user.updateMany({ where: { id: userId, ...NO_EMAIL }, data: { phoneE164: null, phoneVerifiedAt: null, phoneShared: false } });
    const removed = await tx.companyMembership.updateMany({
      where: { companyId, userId, status: { not: MembershipStatus.REMOVED }, role: { name: RoleName.STAFF } },
      data: { status: MembershipStatus.REMOVED, removedAt: new Date(), ...NO_HR_MARKS },
    });
    // The person's sessions in other companies go on; this company's end, and ones without a company too.
    if (removed.count) await endSessionsIn(tx, userId, companyId, true);
    await unlinkLogin(tx, { companyId, employeeId, userId });
    await pickAgain(tx, companyId, { approverId: userId });
  }

  /**
   * Starts again: the login leaves the company and the employee can be invited fresh. For a login that a wrong person
   * got, for example after a mistyped number. Nothing of the employee is lost: their records hang on the employee.
   */
  async reset(actor: RequestUser, employeeId: string) {
    // It takes the login off the staff record, which the employee form refuses too.
    const rules = await this.hrOffice.rulesFor(actor);
    rules.assertMayChangePeople();
    const { companyId, employee, login } = await this.find(actor, employeeId);
    rules.assertNotOwn(employee);
    const userId = this.joinedUser(login);
    await this.prisma.$transaction(async (tx) => {
      await assertMayTouchLogin(tx, actor, userId);
      const paid = await tx.companyMembership.findFirst({ where: { companyId, userId, status: { not: MembershipStatus.REMOVED }, role: { name: { not: RoleName.STAFF } } }, select: { id: true } });
      if (paid) throw new ConflictException(PAID_LOGIN);
      await this.release(tx, companyId, employeeId, userId);
      await tx.staffLogin.delete({ where: { id: login.id } });
      await this.history(tx, actor, employeeId, 'LOGIN_RESET');
    });
    await this.record(actor, employee, 'RESET');
    return { ok: true };
  }

  async cancel(actor: RequestUser, employeeId: string) {
    const { employee, login } = await this.find(actor, employeeId);
    await this.prisma.$transaction(async (tx) => {
      const removed = await tx.staffLogin.deleteMany({ where: { id: login.id, joinedAt: null } });
      if (!removed.count) throw new ConflictException('This person has already joined. Block the login instead.');
      await this.history(tx, actor, employeeId, 'LOGIN_INVITATION_CANCELLED');
    });
    await this.record(actor, employee, 'INVITATION_CANCELLED');
    return { ok: true };
  }

  /** The code HR shows when the SMS does not come. Not for an Admin: whoever sees it could sign in with it. */
  async showCode(actor: RequestUser, employeeId: string) {
    const rules = await this.hrOffice.rulesFor(actor);
    if (!rules.mayLetIn) throw new ForbiddenException('Only the Owner and HR can show a one-time code.');
    await this.assertAvailable(actor);
    const { companyId, employee, login } = await this.find(actor, employeeId);
    rules.assertNotOwn(employee);
    assertPayShown(actor, employee);
    if (login.userId) await assertNotHiddenLogin(this.prisma, actor, companyId, login.userId);
    await assertMayTouchLogin(this.prisma, actor, login.userId);
    const refusal = await this.staffJoin.hrCodeRefusal(login.id);
    if (refusal) throw new ConflictException(refusal);
    const code = newHrCode();
    const expiresAt = new Date(Date.now() + HR_CODE_TTL_MS);
    // In the history before anybody can use it.
    await this.audit.logRequired({
      companyId: actor.companyId, userId: actor.id, action: AuditAction.UPDATE, entityType: 'STAFF_LOGIN', entityId: employee.id,
      newValues: { event: 'HR_CODE_SHOWN', name: employee.name },
    });
    await this.prisma.$transaction(async (tx) => {
      await this.assertStillShown(tx, actor, companyId, employee.id, login.userId);
      await this.history(tx, actor, employee.id, 'LOGIN_CODE_SHOWN');
      await tx.staffLogin.update({
        where: { id: login.id },
        data: { codeHash: hashHrCode(this.config.getOrThrow<string>('JWT_SECRET'), login.id, code), codeExpiresAt: expiresAt, codeAttempts: 0 },
      });
    });
    // The phone app scans it in place of typing. Without the picture the digits still work.
    const qrCodeDataUrl = await QRCode.toDataURL(hrCodeQrText(code), { width: 320, margin: 2 }).catch(() => null);
    // The seconds as well: the clock of the computer that shows the code may be wrong.
    return { code, phone: login.phoneE164, expiresAt: expiresAt.toISOString(), validForSeconds: HR_CODE_TTL_MS / 1000, qrCodeDataUrl };
  }

  /** Signs the person out of this company on every phone and keeps them out. */
  async block(actor: RequestUser, employeeId: string) {
    const { companyId, employee, login } = await this.find(actor, employeeId);
    const userId = this.joinedUser(login);
    const lastUsedHere = (await TenantContext.runWithSystemAccess(() => lastUsedCompanyId(this.prisma, userId))) === companyId;
    await this.prisma.$transaction(async (tx) => {
      await this.changeStatus(tx, companyId, userId, MembershipStatus.ACTIVE, MembershipStatus.SUSPENDED, 'This login is already blocked.');
      await tx.staffLogin.update({ where: { id: login.id }, data: NO_HR_CODE });
      await endSessionsIn(tx, userId, companyId, lastUsedHere);
      await this.history(tx, actor, employeeId, 'LOGIN_BLOCKED');
    });
    await this.record(actor, employee, 'BLOCKED');
    return { ok: true };
  }

  async unblock(actor: RequestUser, employeeId: string) {
    const { companyId, employee, login } = await this.find(actor, employeeId);
    if (!isWorking(employee)) throw new ConflictException(REASONS.LEFT);
    (await this.hrOffice.rulesFor(actor)).assertNotOwn(employee);
    const userId = this.joinedUser(login);
    await this.prisma.$transaction(async (tx) => {
      await this.assertStillShown(tx, actor, companyId, employeeId, userId);
      await assertMayTouchLogin(tx, actor, userId);
      await this.subscriptions.assertUserLimit(companyId, tx, RoleName.STAFF);
      await this.changeStatus(tx, companyId, userId, MembershipStatus.SUSPENDED, MembershipStatus.ACTIVE, 'This login is not blocked.');
      await this.history(tx, actor, employeeId, 'LOGIN_UNBLOCKED');
    });
    await this.record(actor, employee, 'UNBLOCKED');
    return { ok: true };
  }

  /** Only ever a staff login: a paid one is managed on the Users page, with its own rules (last Owner, seats). */
  private async changeStatus(tx: Prisma.TransactionClient, companyId: string, userId: string, from: MembershipStatus, to: MembershipStatus, otherwise: string) {
    const changed = await tx.companyMembership.updateMany({
      where: { companyId, userId, status: from, role: { name: RoleName.STAFF } },
      // What HR decides counts, and not when the person's work ended. The hourly job writes that again where it still holds.
      data: { status: to, workEndedAt: null, sendsUntil: null },
    });
    if (changed.count) return to === MembershipStatus.SUSPENDED ? pickAgain(tx, companyId, { approverId: userId }) : undefined;
    const paid = await tx.companyMembership.findFirst({ where: { companyId, userId, role: { name: { not: RoleName.STAFF } } }, select: { id: true } });
    throw new ConflictException(paid ? PAID_LOGIN : otherwise);
  }

  private joinedUser(login: { userId: string | null }): string {
    if (!login.userId) throw new ConflictException('This person has not joined yet.');
    return login.userId;
  }

  private async find(actor: RequestUser, employeeId: string) {
    const companyId = companyOf(actor);
    const employee = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: EMPLOYEE_FIELDS });
    if (!employee) throw new NotFoundException(REASONS.NOT_FOUND);
    if (!employee.staffLogin) throw new BadRequestException('Invite this person first.');
    return { companyId, employee, login: employee.staffLogin };
  }

  /** Each person's place in this company, for the login they joined with and the one on the employee. */
  private async membershipsOf(companyId: string, employees: EmployeeRow[]): Promise<Map<string, Membership>> {
    const userIds = employees.flatMap((e) => [e.staffLogin?.userId, e.userId].filter((id): id is string => Boolean(id)));
    if (!userIds.length) return new Map();
    const rows = await this.prisma.companyMembership.findMany({ where: { companyId, userId: { in: userIds } }, select: { userId: true, status: true, role: { select: { name: true } } } });
    return new Map(rows.map(({ userId, ...membership }) => [userId, membership]));
  }

  /** Numbers that more than one working employee has. */
  private async sharedNumbers(companyId: string): Promise<Set<string>> {
    const people = await this.prisma.employee.findMany({ where: { companyId, ...WORKING, phone: { not: null } }, select: { phone: true } });
    return numbersUsedTwice(people.map(({ phone }) => phone));
  }

  /** What HR sees on the employee's History tab, in the same transaction as the change. */
  private history(tx: Prisma.TransactionClient, actor: RequestUser, employeeId: string, action: LoginAction) {
    return recordLoginEvent(tx, { companyId: requireCompanyId(actor), actorId: actor.id, employeeId, action });
  }

  private record(actor: RequestUser, employee: { id: string; name: string }, event: string) {
    return this.audit.logTenant(actor, { action: AuditAction.UPDATE, entityType: 'STAFF_LOGIN', entityId: employee.id, newValues: { event, name: employee.name } });
  }
}

const isWorking = (employee: { isActive: boolean; status: EmployeeStatus }) => employee.isActive && employee.status !== EmployeeStatus.EXITED;

function numberChanged(employee: EmployeeRow, state: StaffLoginState): boolean {
  const login = employee.staffLogin;
  // A proven number is the person's own; HR's record may differ from it.
  return Boolean(login && (state === 'INVITED' || (state === 'JOINED' && !login.user?.phoneE164)) && indianMobile(employee.phone) !== login.phoneE164);
}

function stateOf(employee: EmployeeRow, memberships: Map<string, Membership>): StaffLoginState {
  const login = employee.staffLogin;
  const membership = login?.userId ? memberships.get(login.userId) : undefined;
  if (membership && membership.status !== MembershipStatus.REMOVED) {
    if (membership.role.name !== RoleName.STAFF) return 'OTHER_LOGIN';
    return membership.status === MembershipStatus.ACTIVE ? 'JOINED' : 'BLOCKED';
  }
  // A login of the employee that did not come from here. One that was removed from the company does not count.
  const linked = employee.userId && employee.userId !== login?.userId ? memberships.get(employee.userId) : undefined;
  if (linked && linked.status !== MembershipStatus.REMOVED) return 'OTHER_LOGIN';
  if (!login || login.joinedAt) return 'NOT_INVITED';
  return login.expiresAt.getTime() > Date.now() ? 'INVITED' : 'EXPIRED';
}
