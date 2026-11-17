import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { OnboardingStage } from '@prisma/client';
import { verifyTurnstile } from '../../common/security/turnstile';
import { tagFlowError } from './google-flow-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { SubscriptionService } from '../billing/subscription.service';
import { AuthService, type LoginContext } from './auth.service';
import { InviteAcceptDto } from './dto/invite-accept.dto';
import { assertNotPlatformAdminEmail } from '../platform/platform-admin.util';

@Injectable()
export class InviteService {
  private readonly logger = new Logger(InviteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly auth: AuthService,
    private readonly subscriptions: SubscriptionService,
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
    return {
      email: invite.email,
      name: invite.name,
      roleName: invite.role.name,
      shopName: invite.shop?.shopName ?? null,
      companyName: invite.shop?.company?.companyName ?? null,
      inviterName: invite.invitedBy?.name ?? invite.invitedBy?.email ?? null,
      expiresAt: invite.expiresAt.toISOString(),
    };
  }

  async accept(dto: InviteAcceptDto, ctx: LoginContext) {
    const invite = await this.findValidInvite(dto.token);
    // Also covers invitations issued before this check existed, or before the
    // address was added to PLATFORM_ADMIN_EMAILS.
    assertNotPlatformAdminEmail(invite.email, this.config);

    const existing = await this.prisma.user.findUnique({
      where: { email: invite.email },
    });
    if (existing) {
      throw new ConflictException('An account with this email already exists. Please sign in.');
    }

    await this.verifyTurnstile(dto.turnstileToken);

    // Several invites can be pending at once, so the plan limit is checked again here,
    // in the transaction that creates the user.
    const limitCompanyId = invite.shopId
      ? (await this.prisma.shop.findUnique({ where: { id: invite.shopId }, select: { companyId: true } }))?.companyId
      : null;

    const passwordHash = await bcrypt.hash(dto.password, this.bcryptRounds());
    const user = await this.prisma.$transaction(async (tx) => {
      if (limitCompanyId) await this.subscriptions.assertUserLimit(limitCompanyId, tx);
      const created = await tx.user.create({
        data: {
          name: dto.name?.trim() || invite.name || invite.email.split('@')[0],
          email: invite.email,
          passwordHash,
          roleId: invite.roleId,
          shopId: invite.shopId ?? null,
          isActive: true,
          createdById: invite.invitedById,
        },
        include: { role: true, shop: true },
      });

      await tx.userInvitation.update({
        where: { id: invite.id },
        data: { consumedAt: new Date() },
      });

      return created;
    });

    return this.auth.issueSessionForUser(user.id, ctx);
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
    return this.prisma.$transaction(async (tx) => {
      const invite = await tx.userInvitation.findFirst({
        where: { id: inviteId, consumedAt: null, expiresAt: { gt: new Date() } },
        include: { shop: { select: { companyId: true } } },
      });
      if (!invite) throw new BadRequestException('Invalid or expired invitation link.');
      if (invite.email.trim().toLowerCase() !== identity.email) {
        throw tagFlowError(new ForbiddenException(`This invitation is for ${invite.email}. Continue with that Google account.`), 'invite-email');
      }
      assertNotPlatformAdminEmail(invite.email, this.config);
      // Claim the invitation first: two concurrent acceptances cannot both join.
      const claimed = await tx.userInvitation.updateMany({ where: { id: invite.id, consumedAt: null }, data: { consumedAt: new Date() } });
      if (claimed.count !== 1) throw new ConflictException('This invitation was already accepted.');
      if (invite.shop?.companyId) await this.subscriptions.assertUserLimit(invite.shop.companyId, tx);

      if (existingUserId) {
        const user = await tx.user.findUniqueOrThrow({ where: { id: existingUserId } });
        if (user.shopId) {
          throw tagFlowError(new ConflictException('This account already belongs to a workspace. Joining a second workspace with the same account is coming soon; for now, use a different Google account.'), 'already-member');
        }
        await tx.user.update({
          where: { id: user.id },
          data: { roleId: invite.roleId, shopId: invite.shopId ?? null, onboardingStage: OnboardingStage.DONE },
        });
        return user.id;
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
      return created.id;
    });
  }
}
