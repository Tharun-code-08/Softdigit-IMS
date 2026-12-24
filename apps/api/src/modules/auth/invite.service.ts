import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { MembershipStatus, OnboardingStage, Prisma, RoleName } from '@prisma/client';
import { NO_HR_MARKS } from '../../common/auth/hr-marks';
import { assertNotHiddenLogin } from '../../common/auth/hidden-pay';
import { alreadyMember, HrOffice, worksForHr } from '../../common/auth/hr-office.service';
import { markLastUsed } from '../../common/auth/company-members';
import { endHrCodeSessions } from '../../common/auth/company-sessions';
import { TenantContext } from '../../common/tenant/tenant-context';
import { verifyTurnstile } from '../../common/security/turnstile';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { tagFlowError } from './google-flow-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { recordHrChange } from '../employees/hr-history';
import { endsOf } from '../hr-job/leaver-login';
import { SubscriptionService } from '../billing/subscription.service';
import { AuthService, type LoginContext } from './auth.service';
import { InviteAcceptDto } from './dto/invite-accept.dto';
import { assertNotPlatformAdminEmail } from '../platform/platform-admin.util';
import { AccountEmailsService } from './account-emails.service';

@Injectable()
export class InviteService {
  private readonly logger = new Logger(InviteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly auth: AuthService,
    private readonly subscriptions: SubscriptionService,
    private readonly hrOffice: HrOffice,
    @Optional() private readonly accountEmails?: AccountEmailsService,
  ) {}

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private bcryptRounds() {
    const value = Number(this.config.get('BCRYPT_ROUNDS') ?? 12);
    return Number.isFinite(value) && value >= 10 && value <= 14 ? value : 12;
  }

  private verifyTurnstile(responseToken?: string) {
    return verifyTurnstile(this.config, responseToken);
  }

  private async findValidInvite(token: string) {
    const tokenHash = this.hashToken(token);
    const now = new Date();
    const invite = await this.prisma.userInvitation.findFirst({
      where: {
        tokenHash,
        consumedAt: null,
        expiresAt: { gt: now },
      },
      include: {
        role: true,
        shop: { include: { company: true } },
        invitedBy: true,
      },
    });
    if (!invite) {
      throw new BadRequestException('Invalid or expired invitation link.');
    }
    return invite;
  }

  async preview(token: string) {
    const invite = await this.findValidInvite(token);
    // Shown to whoever holds the invitation link (the invitee): an existing account joins by
    // signing in instead of creating a new one.
    const accountExists = Boolean(await this.prisma.user.findUnique({ where: { email: invite.email.trim().toLowerCase() }, select: { id: true } }));
    return {
      accountExists,
      email: invite.email,
      name: invite.name,
      roleName: invite.isHr ? 'HR' : invite.role.name,
      shopName: invite.shop?.shopName ?? null,
      companyName: invite.shop?.company?.companyName ?? null,
      inviterName: invite.invitedBy?.name ?? invite.invitedBy?.email ?? null,
      expiresAt: invite.expiresAt.toISOString(),
    };
  }

  /**
   * A new person accepts with a password. The website shows a captcha; the phone app cannot, and
   * for it the emailed token (random, single use, expiring) is the proof (`captcha: false`).
   */
  async accept(dto: InviteAcceptDto, ctx: LoginContext, options: { captcha?: boolean } = {}) {
    const invite = await this.findValidInvite(dto.token);
    // Also covers invitations issued before this check existed, or before the
    // address was added to PLATFORM_ADMIN_EMAILS.
    assertNotPlatformAdminEmail(invite.email, this.config);

    const existing = await this.prisma.user.findUnique({
      where: { email: invite.email },
    });
    if (existing) {
      throw new ConflictException('You already have an account. Sign in, then join this workspace.');
    }

    if (options.captcha !== false) await this.verifyTurnstile(dto.turnstileToken);

    // Several invites can be pending at once, so the plan limit is checked again here,
    // in the transaction that creates the user.
    const limitCompanyId = invite.shopId
      ? (await this.prisma.shop.findUnique({ where: { id: invite.shopId }, select: { companyId: true } }))?.companyId
      : null;

    const passwordHash = await bcrypt.hash(dto.password, this.bcryptRounds());
    const now = new Date();
    // Chosen through a mail from us, as after "Forgot password": the login is proven to be the person's own.
    const proof = invite.isHr ? { passwordChangedAt: now, loginProvenAt: now, loginProvenFor: invite.email } : {};
    const user = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.userInvitation.updateMany({ where: { id: invite.id, consumedAt: null }, data: { consumedAt: now } });
      if (claimed.count !== 1) throw new BadRequestException('Invalid or expired invitation link.');
      if (limitCompanyId) await this.subscriptions.assertUserLimit(limitCompanyId, tx, invite.role.name);
      const created = await tx.user.create({
        data: {
          name: dto.name?.trim() || invite.name || invite.email.split('@')[0],
          email: invite.email,
          passwordHash,
          roleId: invite.roleId,
          shopId: invite.shopId ?? null,
          isActive: true,
          createdById: invite.invitedById,
          ...proof,
        },
        include: { role: true },
      });
      if (invite.isHr) await this.startInHr(tx, invite, limitCompanyId, created.id);
      return created;
    });
    void this.accountEmails?.invitationAccepted(invite.id, user.id, true);

    return this.auth.issueSessionForUser(user.id, invite.isHr ? { ...ctx, passwordSetAt: now } : ctx);
  }

  /** Whose account the link in the mail is for. */
  async invitedEmail(token: string): Promise<string> {
    return (await this.findValidInvite(token)).email.trim().toLowerCase();
  }

  /** The invitation a Google INVITE round trip carries: same validity rules as accept(). */
  async validInviteForGoogle(token: string): Promise<{ id: string; email: string }> {
    const invite = await this.findValidInvite(token);
    assertNotPlatformAdminEmail(invite.email, this.config);
    return { id: invite.id, email: invite.email };
  }

  /**
   * Accepts an invitation with a verified Google identity; returns the user id to sign in.
   * The Google email must equal the invited email. A new identity becomes a user of the
   * invited workspace (with the invitation's role, never the survey's); an existing account
   * without a workspace joins it. An account that already belongs to a workspace cannot join
   * a second one until multi-workspace membership ships, so it is refused with that reason.
   */
  async acceptWithGoogle(
    inviteId: string,
    identity: { subject: string; email: string; name: string; picture: string | null },
    existingUserId: string | null,
  ): Promise<string> {
    const joined = await this.prisma.$transaction(async (tx) => {
      const invite = await tx.userInvitation.findFirst({
        where: { id: inviteId, consumedAt: null, expiresAt: { gt: new Date() } },
        include: { role: { select: { name: true } }, shop: { select: { companyId: true } } },
      });
      if (!invite) throw new BadRequestException('Invalid or expired invitation link.');
      if (invite.email.trim().toLowerCase() !== identity.email) {
        throw tagFlowError(new ForbiddenException(`This invitation is for ${invite.email}. Continue with that Google account.`), 'invite-email');
      }
      assertNotPlatformAdminEmail(invite.email, this.config);
      // Claim the invitation first: two concurrent acceptances cannot both join.
      const claimed = await tx.userInvitation.updateMany({ where: { id: invite.id, consumedAt: null }, data: { consumedAt: new Date() } });
      if (claimed.count !== 1) throw new ConflictException('This invitation was already accepted.');
      if (!existingUserId && invite.shop?.companyId) await this.subscriptions.assertUserLimit(invite.shop.companyId, tx, invite.role.name);

      if (existingUserId) {
        const { changed } = await this.joinExisting(tx, invite, existingUserId);
        return { inviteId: invite.id, userId: existingUserId, newAccount: false, changed };
      }

      const created = await tx.user.create({
        data: {
          name: identity.name || invite.name || invite.email.split('@')[0],
          email: identity.email,
          avatarUrl: identity.picture,
          // No usable local password for Google-only identities.
          passwordHash: await bcrypt.hash(randomBytes(32).toString('base64url'), this.bcryptRounds()),
          roleId: invite.roleId,
          shopId: invite.shopId ?? null,
          isActive: true,
          createdById: invite.invitedById,
          onboardingStage: OnboardingStage.DONE,
        },
      });
      await tx.oAuthAccount.create({ data: { provider: 'google', providerSubject: identity.subject, verifiedEmail: identity.email, userId: created.id } });
      if (invite.isHr) await this.startInHr(tx, invite, invite.shop?.companyId, created.id);
      return { inviteId: invite.id, userId: created.id, newAccount: true, changed: true };
    });
    if (joined.changed) void this.accountEmails?.invitationAccepted(joined.inviteId, joined.userId, joined.newAccount);
    return joined.userId;
  }

  /**
   * An existing account joins the invited company: a new membership, or a removed one
   * reinstated, with the invitation's role and shop. Joining takes a seat.
   * Already an active member: nothing changes, unless a staff login gets another role. The company becomes their last-used one, so
   * the session that follows opens it.
   */
  private async joinExisting(
    tx: Prisma.TransactionClient,
    invite: { roleId: string; role: { name: RoleName }; shopId: string | null; invitedById: string; isHr: boolean; employeeId: string | null; createdAt: Date; shop: { companyId: string | null } | null },
    userId: string,
  ): Promise<{ companyId: string; changed: boolean }> {
    const companyId = invite.shop?.companyId;
    if (!companyId) throw new BadRequestException('This invitation is not linked to a workspace.');
    const current = await tx.companyMembership.findUnique({ where: { userId_companyId: { userId, companyId } }, include: { role: { select: { name: true } } } });
    // Whoever left after the invitation was sent needs a new one.
    if (current?.status === MembershipStatus.REMOVED && current.removedAt && current.removedAt > invite.createdAt) {
      throw new BadRequestException('This invitation has ended. Ask the company to invite you again.');
    }
    // They got a login here after the Owner invited them: it keeps its role, and the Owner decides about HR.
    if (invite.isHr && current && current.status !== MembershipStatus.REMOVED) throw alreadyMember();
    if (current?.isHr && current.status !== MembershipStatus.REMOVED) throw worksForHr();
    // Whoever paused them opens the login again; an invitation from before that does not.
    if (current?.status === MembershipStatus.SUSPENDED) throw new ForbiddenException('Your login in this company is paused. Ask the company to open it again.');
    // A staff login that accepts an invitation to another role becomes a paid user.
    const leavesStaff = current?.role.name === RoleName.STAFF && current.roleId !== invite.roleId;
    const changed = current?.status !== MembershipStatus.ACTIVE || leavesStaff;
    // The Owner alone changes the login of somebody whose pay is hidden: also after removing it, or with an older invitation.
    if (current && changed) await assertNotHiddenLogin(tx, { role: await this.roleOf(tx, companyId, invite.invitedById) }, companyId, userId);
    if (changed) {
      await this.subscriptions.assertUserLimit(companyId, tx, invite.role.name);
      await tx.companyMembership.upsert({
        where: { userId_companyId: { userId, companyId } },
        create: { userId, companyId, roleId: invite.roleId, defaultShopId: invite.shopId, invitedById: invite.invitedById },
        update: { status: MembershipStatus.ACTIVE, removedAt: null, roleId: invite.roleId, defaultShopId: invite.shopId, invitedById: invite.invitedById, joinedAt: new Date(), ...NO_HR_MARKS },
      });
    }
    if (invite.isHr) {
      // Of an earlier stay: it ended with their place, and must not count as a login for the HR app now.
      await tx.staffLogin.deleteMany({ where: { companyId, userId } });
      await this.startInHr(tx, invite, companyId, userId);
    }
    if (changed) await endHrCodeSessions(tx, userId);
    await markLastUsed(tx, userId, companyId);
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { onboardingStage: true } });
    // Someone who had not finished their own sign-up now has a workspace.
    if (user.onboardingStage === OnboardingStage.PROFILE || user.onboardingStage === OnboardingStage.PLAN) {
      await tx.user.update({ where: { id: userId }, data: { onboardingStage: OnboardingStage.DONE } });
    }
    await tx.user.updateMany({ where: { id: userId, securityReturnStage: { in: [OnboardingStage.PROFILE, OnboardingStage.PLAN] } }, data: { securityReturnStage: OnboardingStage.DONE } });
    return { companyId, changed };
  }

  /** The role the person who invited has now; somebody who left has none that counts. */
  private async roleOf(tx: Prisma.TransactionClient, companyId: string, userId: string): Promise<RoleName> {
    const place = await tx.companyMembership.findUnique({ where: { userId_companyId: { userId, companyId } }, include: { role: { select: { name: true } } } });
    return place?.status === MembershipStatus.ACTIVE ? place.role.name : RoleName.VIEWER;
  }

  /**
   * The place of somebody invited to work for HR alone, in the transaction that made it. The Owner who invited them must
   * still be one, the company still have an HR role, and the person not have left since. With a coming last day the login
   * ends by itself from the start.
   */
  private async startInHr(tx: Prisma.TransactionClient, invite: { invitedById: string; employeeId: string | null }, companyId: string | null | undefined, userId: string): Promise<void> {
    const place = (id: string) => ({ userId_companyId: { userId: id, companyId: companyId! } });
    const inviter = companyId ? await tx.companyMembership.findUnique({ where: place(invite.invitedById), include: { role: { select: { name: true } } } }) : null;
    const now = new Date();
    const ends = companyId && invite.employeeId && (await this.hrOffice.hasPeoplePartsIn(companyId))
      ? await endsOf(tx, { id: invite.employeeId, companyId }, { now, timeZone: await companyTimeZone(tx, companyId) }) : null;
    if (inviter?.status !== MembershipStatus.ACTIVE || inviter.role.name !== RoleName.OWNER || !(await this.hrOffice.isOnIn(companyId!)) || (ends && ends.workEndedAt <= now)) {
      throw new BadRequestException('This invitation has ended. Ask the owner of the company to invite you again.');
    }
    await tx.companyMembership.update({ where: place(userId), data: { isHr: true, ownEmployeeId: invite.employeeId, ...ends } });
    await recordHrChange(tx, { id: userId, companyId: companyId! }, { action: 'HR_JOINED', changes: [{ field: 'userId', to: userId }] });
  }

  /**
   * A signed-in person accepts an invitation sent to their own email address: they join that
   * company with the invitation's role. Returns the company, for the caller to switch to.
   * Invitations belong to the inviting company, so this reads them with system access.
   */
  async joinSignedIn(token: string, actor: { id: string; email: string }): Promise<string> {
    return TenantContext.runWithSystemAccess(async () => {
      const found = await this.findValidInvite(token);
      if (found.email.trim().toLowerCase() !== actor.email.trim().toLowerCase()) {
        throw new ForbiddenException(`This invitation is for ${found.email}. Sign in with that account to join.`);
      }
      assertNotPlatformAdminEmail(found.email, this.config);
      const joined = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.userInvitation.updateMany({ where: { id: found.id, consumedAt: null }, data: { consumedAt: new Date() } });
        if (claimed.count !== 1) throw new ConflictException('This invitation was already accepted.');
        return this.joinExisting(tx, { roleId: found.roleId, role: found.role, isHr: found.isHr, employeeId: found.employeeId, createdAt: found.createdAt, shopId: found.shopId, invitedById: found.invitedById, shop: found.shop ? { companyId: found.shop.companyId } : null }, actor.id);
      });
      if (joined.changed) void this.accountEmails?.invitationAccepted(found.id, actor.id, false);
      return joined.companyId;
    });
  }
}
