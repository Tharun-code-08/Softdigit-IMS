import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, type Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

export type OpenInvitation = {
  id: string;
  email: string;
  name: string | null;
  role: { id: string; name: RoleName };
  shop: { id: string; shopNumber: string; shopName: string } | null;
  /** Null when whoever invited them is no longer in the company. */
  invitedBy: { id: string; name: string } | null;
  invitedAt: Date;
  expiresAt: Date;
};

/** Nobody has come yet, and the link still works. Invitations to HR are the Owner's alone and have a list of their own. */
export const openIn = (companyId: string) =>
  ({ isHr: false, consumedAt: null, expiresAt: { gt: new Date() }, shop: { companyId } }) satisfies Prisma.UserInvitationWhereInput;

/**
 * Users: who was invited and has not come yet. Somebody who manages the users of some shops sees the invitations to those
 * shops, as in the list of users. The sending is UsersService.invite.
 */
@Injectable()
export class UserInvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The newest first. An invitation that has ended is simply sent again. */
  async open(actor: RequestUser): Promise<OpenInvitation[]> {
    const rows = await this.prisma.userInvitation.findMany({
      where: { ...openIn(requireCompanyId(actor)), ...this.inShopsOf(actor) },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, email: true, name: true, createdAt: true, expiresAt: true, invitedById: true,
        role: { select: { id: true, name: true } },
        shop: { select: { id: true, shopNumber: true, shopName: true } },
      },
    });
    if (!rows.length) return [];
    // Read by themselves: a company does not see somebody who has left it, and the invitation stays.
    const people = await this.prisma.user.findMany({ where: { id: { in: rows.map(({ invitedById }) => invitedById) } }, select: { id: true, name: true } });
    return rows.map(({ createdAt, invitedById, ...row }) => ({ ...row, invitedBy: people.find(({ id }) => id === invitedById) ?? null, invitedAt: createdAt }));
  }

  /** The link in the mail stops working. Only an Owner cancels an invitation to be one, as with an Owner's login. */
  async cancel(actor: RequestUser, id: string) {
    const invitation = await this.prisma.userInvitation.findFirst({
      where: { id, isHr: false, shop: { companyId: requireCompanyId(actor) }, ...this.inShopsOf(actor) },
      select: { email: true, roleId: true, shopId: true, role: { select: { name: true } } },
    });
    if (!invitation) throw new NotFoundException('Invitation not found.');
    const { role, ...oldValues } = invitation;
    if (role.name === RoleName.OWNER && actor.role !== RoleName.OWNER) {
      throw new ForbiddenException('Only the organisation owner can cancel an invitation to the Owner role');
    }
    const { count } = await this.prisma.userInvitation.updateMany({ where: { id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (!count) throw new ConflictException('This invitation was already accepted or cancelled.');
    await this.audit.logTenant(actor, { action: AuditAction.UPDATE, entityType: 'USER_INVITATION', entityId: id, oldValues, newValues: { cancelled: true } });
    return { ok: true as const };
  }

  private inShopsOf(actor: RequestUser): Prisma.UserInvitationWhereInput {
    const shopIds = shopIdsForUser(actor);
    return shopIds ? { shopId: { in: shopIds } } : {};
  }
}
