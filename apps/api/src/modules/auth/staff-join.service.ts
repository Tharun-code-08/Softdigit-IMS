import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, MembershipStatus, OnboardingStage, Prisma, RoleName } from '@prisma/client';
import { endHrCodeSessions } from '../../common/auth/company-sessions';
import { NO_HR_MARKS, withHrMarks } from '../../common/auth/hr-marks';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { isHiddenLogin } from '../../common/auth/hidden-pay';
import { HrOffice } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { resolveRolePermissions } from '../../common/auth/role-permissions';
import { HR_APP_CLIENT } from '../../common/auth/app-session';
import { markLastUsed } from '../../common/auth/company-members';
import { NO_EMAIL, hasRealEmail, noEmailAddress } from '../../common/auth/no-email';
import { refusal as because } from '../../common/auth/sign-in-refusals';
import { HR_CODE_MAX_ATTEMPTS, NO_HR_CODE, hashHrCode, sameHash, worksWithNumber, type JoinedBy } from '../../common/auth/staff-login';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SubscriptionService } from '../billing/subscription.service';
import { recordLoginEvent } from '../employees/hr-history';
import { linkLogin } from '../employees/link-login';
import type { LoginContext } from './auth.service';

const WITH_PEOPLE = {
  company: { select: { companyName: true, suspendedAt: true, isActive: true } },
  employee: { select: { name: true, phone: true, shopId: true, isActive: true, status: true, userId: true, payHiddenAt: true } },
  user: {
    select: {
      isActive: true, deletedAt: true, email: true, mfaEnabled: true, phoneE164: true,
      memberships: { where: { status: { not: MembershipStatus.REMOVED } }, select: { companyId: true, status: true, isHr: true, seesPay: true, role: { select: { name: true } } } },
    },
  },
} satisfies Prisma.StaffLoginInclude;
export type StaffLoginRow = Prisma.StaffLoginGetPayload<{ include: typeof WITH_PEOPLE }>;

export const HR_CODE_REFUSED = 'That code is not correct or has ended. Ask HR for a new one.';
const SMS_ONLY = 'This person can sign in only with the SMS code.';
const INVITATION_ENDED = 'This invitation has ended or was already used. Ask HR to invite you again.';
const NUMBER_JUST_TAKEN = 'This number was just used by another login. Sign in with your number again.';

/** An invitation somebody can still accept. */
const isOpen = (row: StaffLoginRow) =>
  !row.joinedAt && row.expiresAt.getTime() > Date.now() && worksWithNumber(row.employee, row.phoneE164) && row.company.isActive && !row.company.suspendedAt;
const canUse = (row: StaffLoginRow) => Boolean(row.userId && row.user?.isActive && !row.user.deletedAt);

/**
 * Joining the HR app. HR invites an employee by mobile number (StaffLogin); the first sign-in with that number accepts
 * it. No email is needed. Every rule is checked when a code is used, not only when HR invited or showed it.
 *
 * A number belongs to an account (User.phoneE164) only after an SMS code proved it. HR's code proves nothing, so a
 * login opened with it keeps no number, and its session (sign-in method `hr_code`) never sees another company's
 * invitation. When a number is proven, or a login joins another company, its older sessions end: whoever showed or used
 * a code before must not come along.
 */
/** Who signs in with HR's code, and whether their pay was hidden when the code was looked up. */
type OpenedWithCode = { userId: string; companyId: string; wasHidden: boolean };

@Injectable()
export class StaffJoinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly subscriptions: SubscriptionService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** Whether a number that no account holds opens something in the HR app: an invitation, or a login joined with HR's code. */
  knowsNumber(phoneE164: string): Promise<boolean> {
    return TenantContext.runWithSystemAccess(async () => {
      const found = await this.findByNumber(phoneE164);
      return Boolean(found.login || found.invitations.length);
    });
  }

  /** After the SMS code: the login this number opens. An open invitation becomes one here. */
  openWithProvenNumber(phoneE164: string, ctx: LoginContext): Promise<string> {
    return TenantContext.runWithSystemAccess(async () => {
      const { login, invitations } = await this.findByNumber(phoneE164);
      if (!login) {
        const joined = await this.joinFirst(invitations, null, 'SMS', ctx);
        if (!joined) throw new UnauthorizedException(because(401, 'NUMBER_CLOSED', 'This number can no longer be used to sign in. Ask HR to invite you again.'));
        return joined.userId;
      }
      try {
        // Joined with HR's code before: the number is proven now, and what was opened with a code ends.
        await this.prisma.$transaction(async (tx) => {
          const proven = await tx.user.updateMany({ where: { id: login, phoneE164: null }, data: { phoneE164, phoneShared: false, phoneVerifiedAt: new Date() } });
          if (!proven.count) throw new ConflictException(because(409, 'NUMBER_JUST_TAKEN', NUMBER_JUST_TAKEN));
          await endOlderSignIns(tx, login);
        });
      } catch (error) {
        throw numberTaken(error);
      }
      return login;
    });
  }

  /**
   * HR's code in place of the SMS code. One answer for every failure, so nobody learns which numbers have a code.
   * Two companies may each have shown a code for the number: the code decides which login opens.
   */
  openWithHrCode(phoneE164: string, code: string, ctx: LoginContext): Promise<OpenedWithCode> {
    return TenantContext.runWithSystemAccess(async () => {
      const live = await this.prisma.staffLogin.findMany({ where: { phoneE164, codeHash: { not: null }, codeExpiresAt: { gt: new Date() } }, include: WITH_PEOPLE });
      let match: StaffLoginRow | null = null;
      for (const row of live) {
        // Count the try before checking, so parallel guesses cannot exceed the limit.
        const reserved = await this.prisma.staffLogin.updateMany({
          where: { id: row.id, codeHash: row.codeHash, codeAttempts: { lt: HR_CODE_MAX_ATTEMPTS } },
          data: { codeAttempts: { increment: 1 } },
        });
        if (reserved.count && sameHash(row.codeHash!, hashHrCode(this.config.getOrThrow<string>('JWT_SECRET'), row.id, code))) match = row;
      }
      const refused = () => new BadRequestException(because(400, 'HR_CODE_REFUSED', HR_CODE_REFUSED));
      if (!match) throw refused();
      const { id, codeHash, companyId, employeeId } = match;
      const useUp = async (tx: Pick<Prisma.TransactionClient, 'staffLogin'>) => {
        const used = await tx.staffLogin.updateMany({ where: { id, codeHash }, data: NO_HR_CODE });
        if (!used.count) throw refused();
      };
      const refusal = await this.hrCodeRefusal(id);
      let userId = match.userId;
      const wasHidden = match.employee.payHiddenAt !== null || (!!userId && (await isHiddenLogin(this.prisma, companyId, userId)));
      if (refusal || !userId) await useUp(this.prisma);
      if (refusal) throw new ForbiddenException(because(403, 'HR_CODE_NOT_ALLOWED', refusal));
      if (userId) {
        const actorId = userId;
        // The code and its line in HR's history go together. For a new login, joining writes the line.
        await this.prisma.$transaction(async (tx) => {
          await useUp(tx);
          await recordLoginEvent(tx, { companyId, actorId, employeeId, action: 'LOGIN_CODE_USED' });
        });
      } else userId = await this.join(match, null, 'HR_CODE', ctx);
      await this.record(match, userId, 'HR_CODE_USED', ctx);
      return { userId, companyId, wasHidden };
    });
  }

  /**
   * After the sign-in is opened: the Owner may have hidden this person's pay while HR's code was being used, and ended the
   * sign-ins there were. A code used for somebody already hidden is one the Owner showed.
   */
  endIfHiddenMeanwhile({ userId, companyId, wasHidden }: OpenedWithCode): Promise<void> {
    if (wasHidden) return Promise.resolve();
    return TenantContext.runWithSystemAccess(async () => {
      if (!(await isHiddenLogin(this.prisma, companyId, userId))) return;
      await this.prisma.$transaction((tx) => endHrCodeSessions(tx, userId));
      throw new ForbiddenException(because(403, 'HR_CODE_NOT_ALLOWED', SMS_ONLY));
    });
  }

  /**
   * Why HR's code may not open this login, or null. It opens only a plain staff login of this one company: whoever
   * shows the code could use it, so it must never reach an account with an email, two-step, or another company.
   */
  hrCodeRefusal(staffLoginId: string): Promise<string | null> {
    return TenantContext.runWithSystemAccess(async () => {
      const row = await this.prisma.staffLogin.findUnique({ where: { id: staffLoginId }, include: WITH_PEOPLE });
      if (!row) return 'Invite this person first.';
      if (!row.userId) {
        if (!isOpen(row)) return 'The invitation has ended, or the mobile number was changed. Invite this person again first.';
        if (row.employee.userId) return 'This employee already has a login.';
        // A switched-off account keeps its number for good; the code is then the only way in.
        const usable = { isActive: true, deletedAt: null };
        const elsewhere =
          (await this.prisma.user.findFirst({ where: { phoneE164: row.phoneE164, ...usable }, select: { id: true } })) ??
          (await this.prisma.staffLogin.findFirst({ where: { phoneE164: row.phoneE164, user: usable }, select: { id: true } }));
        return elsewhere ? SMS_ONLY : null;
      }
      if (!canUse(row)) return 'This login is switched off.';
      if (!row.employee.isActive || row.employee.status === 'EXITED') return 'This employee has left.';
      const [membership, ...others] = row.user!.memberships;
      const plainHere = !others.length && membership?.companyId === row.companyId && membership.role.name === RoleName.STAFF && !membership.isHr && !membership.seesPay;
      if (!plainHere || row.user!.mfaEnabled || hasRealEmail(row.user!.email)) return SMS_ONLY;
      return membership.status === MembershipStatus.ACTIVE ? null : 'This login is blocked. Unblock it first.';
    });
  }

  /** Open invitations to the person's own proven number, for "Join this company?". Only after signing in with that number. */
  invitationsFor(actor: { id: string; appDeviceId?: string }) {
    return TenantContext.runWithSystemAccess(async () => {
      const session = actor.appDeviceId ? await this.numberSession({ userId: actor.id, deviceId: actor.appDeviceId }) : null;
      const rows = session ? await this.openFor(actor.id) : [];
      return rows.map((row) => ({ id: row.id, companyName: row.company.companyName, expiresAt: row.expiresAt.toISOString() }));
    });
  }

  /** "Yes, join this company": returns the company, for the caller to switch this session to. */
  accept(actor: { id: string }, invitationId: string, sessionId: string | null, ctx: LoginContext): Promise<string> {
    return TenantContext.runWithSystemAccess(async () => {
      const session = sessionId ? await this.numberSession({ userId: actor.id, id: sessionId }) : null;
      if (!session) throw new ForbiddenException('Sign in with your mobile number again, then join this company.');
      const row = (await this.openFor(actor.id)).find((r) => r.id === invitationId);
      if (!row) throw new NotFoundException(because(404, 'INVITATION_ENDED', INVITATION_ENDED));
      await this.join(row, actor.id, 'ACCOUNT', ctx, session);
      return row.companyId;
    });
  }

  /** Somebody signs in with their number and has no open company: an invitation to it is accepted at once. */
  joinWithoutCompany(userId: string, ctx: LoginContext): Promise<string | null> {
    return TenantContext.runWithSystemAccess(async () => (await this.joinFirst(await this.openFor(userId), userId, 'ACCOUNT', ctx))?.companyId ?? null);
  }

  /** A session HR's code opened may use the app, but not tie the login to an authenticator or a number of its own. */
  async assertOwnSignIn(actor: Pick<RequestUser, 'id' | 'role' | 'appDeviceId' | 'sessionId'>): Promise<void> {
    const session = await this.prisma.session.findFirst({
      // Tokens from before they named their session: the newest one of this phone or browser.
      where: { userId: actor.id, ...(actor.sessionId ? { id: actor.sessionId } : { deviceId: actor.appDeviceId ?? null }) },
      orderBy: { createdAt: 'desc' },
      select: { authMethod: true, revokedAt: true },
    });
    const staffWithout = actor.role === RoleName.STAFF && (!session || session.revokedAt);
    if (staffWithout || session?.authMethod === 'hr_code') throw new ForbiddenException('Sign in with the SMS code first, then set up two-step sign-in.');
  }

  /** A live HR app session that began with the person's own number (an SMS code), not with HR's code or a password. */
  private numberSession(where: { userId: string; id?: string; deviceId?: string }) {
    return this.prisma.session.findFirst({
      where: { ...where, client: HR_APP_CLIENT, authMethod: 'phone', revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, deviceId: true },
    });
  }

  /** Joins the first company that can take the person now; one that cannot does not stand in the way of the next. */
  private async joinFirst(rows: StaffLoginRow[], userId: string | null, by: JoinedBy, ctx: LoginContext): Promise<{ userId: string; companyId: string } | null> {
    let refusal: unknown = null;
    for (const row of rows) {
      try {
        return { userId: await this.join(row, userId, by, ctx), companyId: row.companyId };
      } catch (error) {
        if (!(error instanceof ForbiddenException || error instanceof ConflictException)) throw error;
        refusal ??= error;
      }
    }
    if (refusal) throw refusal;
    return null;
  }

  private async openFor(userId: string): Promise<StaffLoginRow[]> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { phoneE164: true, phoneVerifiedAt: true, memberships: { where: { status: MembershipStatus.SUSPENDED }, select: { companyId: true } } },
    });
    if (!user?.phoneE164 || !user.phoneVerifiedAt) return [];
    const blockedIn = new Set(user.memberships.map((m) => m.companyId));
    const rows = await this.rowsOf(user.phoneE164);
    return rows.filter((row) => isOpen(row) && !blockedIn.has(row.companyId) && (!row.employee.userId || row.employee.userId === userId));
  }

  private rowsOf(phoneE164: string) {
    return this.prisma.staffLogin.findMany({ where: { phoneE164 }, include: WITH_PEOPLE, orderBy: { invitedAt: 'asc' } });
  }

  /** What a number without an account opens: a login joined with HR's code, or else its open invitations. */
  private async findByNumber(phoneE164: string): Promise<{ login: string | null; invitations: StaffLoginRow[] }> {
    // An account that holds the number signs in the usual way; a switched-off one keeps it too.
    if (await this.prisma.user.findFirst({ where: { phoneE164 }, select: { id: true } })) return { login: null, invitations: [] };
    const rows = await this.rowsOf(phoneE164);
    // Only a staff login that never proved a number: someone who took their number away keeps it that way.
    const joined = rows.filter((row) => canUse(row) && !row.user!.phoneE164 && !hasRealEmail(row.user!.email) && worksWithNumber(row.employee, phoneE164));
    const active = joined.find((row) => row.user!.memberships.some((m) => m.status === MembershipStatus.ACTIVE));
    const invitations = rows.filter((row) => isOpen(row) && !row.employee.userId);
    if (active || !invitations.length) return { login: (active ?? joined[0])?.userId ?? null, invitations: [] };
    return { login: null, invitations };
  }

  /** Turns an invitation into a login: a new account without an email, or a membership for an account that exists. */
  private async join(row: StaffLoginRow, existingUserId: string | null, by: JoinedBy, ctx: LoginContext, session?: { id: string; deviceId: string | null }): Promise<string> {
    if (existingUserId) await this.assertMayBeLinked(row, existingUserId);
    const passwordHash = existingUserId ? null : await bcrypt.hash(randomBytes(32).toString('base64url'), 10);
    let userId: string;
    try {
      userId = await this.prisma.$transaction(async (tx) => {
        // Claim it first: two sign-ins at the same moment cannot both join.
        const claimed = await tx.staffLogin.updateMany({
          // The same invitation that was checked above, not a newer one from somebody else.
          where: { id: row.id, phoneE164: row.phoneE164, invitedById: row.invitedById, joinedAt: null, expiresAt: { gt: new Date() } },
          data: { joinedAt: new Date(), joinedBy: by, ...NO_HR_CODE },
        });
        const now = claimed.count ? await tx.staffLogin.findUnique({ where: { id: row.id }, include: WITH_PEOPLE }) : null;
        if (!now || !worksWithNumber(now.employee, now.phoneE164) || !now.company.isActive || now.company.suspendedAt) throw new ConflictException(because(409, 'INVITATION_ENDED', INVITATION_ENDED));
        await this.subscriptions.assertUserLimit(row.companyId, tx, RoleName.STAFF);
        const role = await tx.role.findUniqueOrThrow({ where: { name: RoleName.STAFF }, select: { id: true } });
        const id =
          existingUserId ??
          (await tx.user.create({
            data: {
              name: now.employee.name,
              email: noEmailAddress(),
              passwordHash: passwordHash!,
              // The home shop stays empty: the membership below says where the person works.
              roleId: role.id,
              onboardingStage: OnboardingStage.DONE,
              createdById: row.invitedById,
              ...(by === 'SMS' ? { phoneE164: row.phoneE164, phoneVerifiedAt: new Date() } : {}),
            },
            select: { id: true },
          })).id;
        await this.addMembership(tx, { userId: id, companyId: row.companyId, roleId: role.id, shopId: now.employee.shopId, invitedById: row.invitedById });
        await linkLogin(tx, { companyId: row.companyId, employeeId: row.employeeId, userId: id });
        await tx.staffLogin.update({ where: { id: row.id }, data: { userId: id } });
        if (existingUserId) await endOlderSignIns(tx, id, session);
        await recordLoginEvent(tx, { companyId: row.companyId, actorId: id, employeeId: row.employeeId, action: 'LOGIN_JOINED' });
        if (by === 'HR_CODE') await recordLoginEvent(tx, { companyId: row.companyId, actorId: id, employeeId: row.employeeId, action: 'LOGIN_CODE_USED' });
        return id;
      });
    } catch (error) {
      throw numberTaken(error);
    }
    await this.record(row, userId, 'JOINED', ctx, by);
    return userId;
  }

  /**
   * Somebody who can change staff or pay is linked to a staff record only by the Owner's
   * invitation.
   */
  private async assertMayBeLinked(row: StaffLoginRow, userId: string) {
    const { companyId, invitedById } = row;
    const placeOf = (id: string) => this.prisma.companyMembership.findUnique({ where: { userId_companyId: { userId: id, companyId } }, include: { role: true } });
    const place = await placeOf(userId);
    if (place?.status !== MembershipStatus.ACTIVE) return;
    const rights = withHrMarks(await resolveRolePermissions(this.prisma, companyId, place.role), place);
    if (!['employee:write', 'payroll:manage'].some((right) => holdsPermission(rights, right))) return;
    const inviter = invitedById ? await placeOf(invitedById) : null;
    if (inviter?.status === MembershipStatus.ACTIVE && inviter.role.name === RoleName.OWNER) return;
    (await this.hrOffice.rulesFor({ id: userId, companyId, role: place.role.name, isHr: place.isHr, seesPay: place.seesPay ?? undefined })).assertNotOwn({ id: null, userId });
  }

  /** A person who already works here keeps their role; a blocked one stays out. */
  private async addMembership(tx: Prisma.TransactionClient, m: { userId: string; companyId: string; roleId: string; shopId: string | null; invitedById: string | null }) {
    const key = { userId_companyId: { userId: m.userId, companyId: m.companyId } };
    const current = await tx.companyMembership.findUnique({ where: key, select: { status: true } });
    if (current?.status === MembershipStatus.SUSPENDED) throw new ForbiddenException(because(403, 'LOGIN_BLOCKED', 'Your login in this company is blocked. Ask HR.'));
    if (current?.status !== MembershipStatus.ACTIVE) {
      const place = { roleId: m.roleId, defaultShopId: m.shopId, invitedById: m.invitedById };
      await tx.companyMembership.upsert({
        where: key,
        create: { userId: m.userId, companyId: m.companyId, ...place },
        update: { ...place, status: MembershipStatus.ACTIVE, removedAt: null, joinedAt: new Date(), ...NO_HR_MARKS },
      });
    }
    await markLastUsed(tx, m.userId, m.companyId);
    // Someone who had not finished their own sign-up now has a workspace.
    await tx.user.updateMany({ where: { id: m.userId, onboardingStage: { in: [OnboardingStage.PROFILE, OnboardingStage.PLAN] } }, data: { onboardingStage: OnboardingStage.DONE } });
    await tx.user.updateMany({ where: { id: m.userId, securityReturnStage: { in: [OnboardingStage.PROFILE, OnboardingStage.PLAN] } }, data: { securityReturnStage: OnboardingStage.DONE } });
  }

  private record(row: StaffLoginRow, userId: string, event: 'JOINED' | 'HR_CODE_USED', ctx: LoginContext, by?: JoinedBy) {
    return this.audit.log({
      companyId: row.companyId, userId, action: AuditAction.UPDATE, entityType: 'STAFF_LOGIN', entityId: row.employeeId,
      newValues: { event, ...(by ? { by } : {}), name: row.employee.name },
      ipAddress: ctx.ip ?? null, userAgent: ctx.userAgent ?? null, deviceId: ctx.deviceId ?? null, requestId: ctx.requestId,
    });
  }
}



/** A unique value taken in the same moment is a plain "try again", not a server error. */
function numberTaken(error: unknown): unknown {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return error;
  return new ConflictException(because(409, 'NUMBER_JUST_TAKEN', NUMBER_JUST_TAKEN));
}

/**
 * Ends what an older sign-in left behind, except the session in use. All of it for a staff login without an email. An
 * account with an email keeps its website and stock app: nobody else could have opened those with HR's code.
 */
async function endOlderSignIns(tx: Prisma.TransactionClient, userId: string, keep?: { id: string; deviceId: string | null }): Promise<void> {
  const now = new Date();
  const others = keep?.deviceId ? { deviceId: { not: keep.deviceId } } : {};
  const staffOnly = await tx.user.updateMany({ where: { id: userId, ...NO_EMAIL }, data: { sessionsRevokedAt: now } });
  await tx.session.updateMany({
    where: { userId, revokedAt: null, ...(keep ? { id: { not: keep.id } } : {}), ...(staffOnly.count ? {} : { client: HR_APP_CLIENT }) },
    data: { revokedAt: now },
  });
  if (!staffOnly.count) return;
  await tx.trustedAppDevice.updateMany({ where: { userId, revokedAt: null, ...others }, data: { revokedAt: now } });
  await tx.trustedMfaDevice.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
  await tx.stepUpDevice.deleteMany({ where: { userId, ...others } });
}
