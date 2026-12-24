import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, MembershipStatus, RoleName } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { alreadyMember, HrOffice } from '../../common/auth/hr-office.service';
import { MailService } from '../../common/mail/mail.service';
import { buildUserInviteAcceptUrl } from '../../common/mail/portal-url';
import { userInviteHtml, userInviteSubject, userInviteText } from '../../common/mail/user-invite.template';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type RightsAction } from '../employees/hr-history';
import { endsOf } from '../hr-job/leaver-login';
import { assertNotPlatformAdminEmail } from '../platform/platform-admin.util';
import type { HrInvitationDto } from './hr-invitation.dto';
import { companyOfOwner, hrNotAvailable } from './hr-roles.service';

const HOURS = 72;

/**
 * Invites somebody to work for HR alone. They get a login with the staff role and the HR mark: it takes no paid place,
 * and opens the HR pages and nothing else of the website. Everything is checked again when they accept (InviteService).
 */
@Injectable()
export class HrInvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly office: HrOffice,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  /** The open ones; an ended one is simply sent again. */
  async open(companyId: string) {
    const rows = await this.prisma.userInvitation.findMany({
      where: { isHr: true, consumedAt: null, expiresAt: { gt: new Date() }, shop: { companyId } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, email: true, name: true, createdAt: true, expiresAt: true, employee: { select: { id: true, name: true } } },
    });
    return rows.map(({ createdAt, ...row }) => ({ ...row, invitedAt: createdAt }));
  }

  async invite(actor: RequestUser, { email, employeeId, name, shopId }: HrInvitationDto) {
    const companyId = companyOfOwner(actor);
    if (!(await this.office.isOnIn(companyId))) throw hrNotAvailable();
    assertNotPlatformAdminEmail(email, this.config);
    await this.assertNotHereYet(companyId, email);
    if (employeeId) await this.assertWorksHere(companyId, employeeId);
    const [shop, company, inviter, role] = await Promise.all([
      this.homeShop(companyId, shopId, actor.shopId),
      this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { companyName: true } }),
      this.prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select: { name: true, email: true } }),
      this.prisma.role.findUniqueOrThrow({ where: { name: RoleName.STAFF }, select: { id: true } }),
    ]);

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + HOURS * 3_600_000);
    const { id } = await this.prisma.$transaction(async (tx) => {
      await tx.userInvitation.updateMany({ where: { email, consumedAt: null, shop: { companyId } }, data: { consumedAt: new Date() } });
      const made = await tx.userInvitation.create({
        data: { email, name: name?.trim() || null, roleId: role.id, shopId: shop.id, isHr: true, employeeId, tokenHash: createHash('sha256').update(token).digest('hex'), invitedById: actor.id, expiresAt },
        select: { id: true },
      });
      await recordHrChange(tx, actor, { action: 'HR_INVITED', changes: [{ field: 'email', to: email }] });
      await this.record(actor, companyId, made.id, 'HR_INVITED');
      return made;
    });

    const content = {
      inviteUrl: buildUserInviteAcceptUrl(this.config, token), companyName: company.companyName, inviteeEmail: email, inviteeName: name,
      inviterName: inviter.name, roleName: 'HR', shopName: null, expiresHours: HOURS,
    };
    try {
      // Past the mail settings of the workspace, as every invitation to see salaries.
      await this.mail.sendPlatformMail({
        template: 'user_invite', sensitive: true, to: email, subject: userInviteSubject(content.companyName), text: userInviteText(content), html: userInviteHtml(content),
        fromName: company.companyName, replyTo: inviter.email, companyId,
      });
    } catch {
      await this.prisma.userInvitation.updateMany({ where: { id, consumedAt: null }, data: { consumedAt: new Date() } });
      throw new ServiceUnavailableException('The invitation could not be sent by email. Try again later.');
    }
    return { id, email, expiresAt };
  }

  async cancel(actor: RequestUser, id: string) {
    const companyId = companyOfOwner(actor);
    await this.prisma.$transaction(async (tx) => {
      const open = await tx.userInvitation.findFirst({ where: { id, isHr: true, shop: { companyId } }, select: { email: true } });
      if (!open) throw new NotFoundException('Invitation not found.');
      const cancelled = await tx.userInvitation.updateMany({ where: { id, consumedAt: null }, data: { consumedAt: new Date() } });
      if (!cancelled.count) throw new ConflictException('This invitation was already accepted or cancelled.');
      await recordHrChange(tx, actor, { action: 'HR_INVITATION_CANCELLED', changes: [{ field: 'email', to: open.email }] });
      await this.record(actor, companyId, id, 'HR_INVITATION_CANCELLED');
    });
    return { ok: true as const };
  }

  /** Somebody who has left could not accept: with their last day the access to HR ends. */
  private async assertWorksHere(companyId: string, employeeId: string) {
    const now = new Date();
    const ends = await endsOf(this.prisma, { id: employeeId, companyId }, { now, timeZone: await companyTimeZone(this.prisma, companyId) });
    if (ends === undefined) throw new BadRequestException('This staff record is not of your company.');
    if (ends && ends.workEndedAt <= now && (await this.office.hasPeoplePartsIn(companyId))) {
      throw new BadRequestException({ code: 'HAS_LEFT', message: 'This person has left. Choose the staff record of somebody who works here, or none.' });
    }
  }

  /** Somebody who has a login here gets the HR role beside it. Says nothing about logins of other companies. */
  private async assertNotHereYet(companyId: string, email: string) {
    const here = await TenantContext.runWithSystemAccess(() =>
      this.prisma.companyMembership.findFirst({ where: { companyId, status: { not: MembershipStatus.REMOVED }, user: { email } }, select: { id: true } }),
    );
    if (here) throw alreadyMember();
  }

  /** A login needs a home shop, although HR works for every shop. */
  private async homeShop(companyId: string, wanted: string | undefined, ofOwner: string | null) {
    const shops = await this.prisma.shop.findMany({ where: { companyId, isActive: true }, select: { id: true }, orderBy: { shopNumber: 'asc' } });
    const shop = wanted ? shops.find(({ id }) => id === wanted) : (shops.find(({ id }) => id === ofOwner) ?? shops[0]);
    if (!shop) throw new BadRequestException(wanted ? 'This shop is not an active shop of your company.' : 'Add a shop first.');
    return shop;
  }

  private record(actor: RequestUser, companyId: string, invitationId: string, event: RightsAction) {
    return this.audit.logRequired({ companyId, userId: actor.id, action: AuditAction.UPDATE, entityType: 'HR_ROLE', entityId: invitationId, newValues: { event } });
  }
}
