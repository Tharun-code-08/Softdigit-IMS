import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditAction, type RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, isShopScopedRole, requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { SetShopAccessDto } from './dto/set-shop-access.dto';
import { UsersService } from './users.service';

export type ShopAccessView = {
  userId: string;
  role: RoleName;
  homeShopId: string | null;
  /** Company-wide roles already work in every shop: there is nothing to grant. */
  shopScoped: boolean;
  grants: { shopId: string; shopNumber: string; shopName: string; role: RoleName | null }[];
};

/**
 * Admin → Users: the shops a shop-scoped person may act in besides their home shop, each with an
 * optional role that narrows them there (B6.1b over B6.1a's user_shop_access).
 */
@Injectable()
export class UserShopAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
  ) {}

  async get(actor: RequestUser, userId: string): Promise<ShopAccessView> {
    // Finds the person in the actor's company and checks the actor may manage them.
    const target = await this.users.get(actor, userId);
    const companyId = requireCompanyId(actor);
    const rows = await this.prisma.userShopAccess.findMany({
      where: { userId, companyId, ...(target.shopId ? { shopId: { not: target.shopId } } : {}) },
      select: { shopId: true, shop: { select: { shopNumber: true, shopName: true } }, role: { select: { name: true } } },
      orderBy: { shop: { shopNumber: 'asc' } },
    });
    return {
      userId,
      role: target.role.name,
      homeShopId: target.shopId,
      shopScoped: isShopScopedRole(target.role.name),
      grants: rows.map((row) => ({ shopId: row.shopId, shopNumber: row.shop.shopNumber, shopName: row.shop.shopName, role: row.role?.name ?? null })),
    };
  }

  async set(actor: RequestUser, userId: string, dto: SetShopAccessDto): Promise<ShopAccessView> {
    const before = await this.get(actor, userId);
    if (!before.shopScoped) {
      throw new BadRequestException(`${before.role} already works in every shop of the company`);
    }
    const companyId = requireCompanyId(actor);
    const grants = dto.grants.filter((g) => g.shopId !== before.homeShopId);
    const shopIds = grants.map((g) => g.shopId);
    if (new Set(shopIds).size !== shopIds.length) throw new BadRequestException('A shop is listed twice');
    // The actor may only hand out shops they can reach themselves.
    for (const shopId of shopIds) assertShopScope(actor, shopId);
    const shops = await this.prisma.shop.findMany({ where: { id: { in: shopIds }, companyId }, select: { id: true } });
    if (shops.length !== shopIds.length) throw new BadRequestException('Every shop must belong to this company');
    const roleNames = [...new Set(grants.map((g) => g.role).filter((r): r is NonNullable<typeof r> => Boolean(r)))];
    const roles = new Map((await this.prisma.role.findMany({ where: { name: { in: roleNames } }, select: { id: true, name: true } })).map((r) => [r.name, r.id]));

    await this.prisma.$transaction(async (tx) => {
      await tx.userShopAccess.deleteMany({ where: { userId, companyId, ...(before.homeShopId ? { shopId: { not: before.homeShopId } } : {}) } });
      if (grants.length > 0) {
        await tx.userShopAccess.createMany({
          data: grants.map((g) => ({ userId, companyId, shopId: g.shopId, roleId: g.role ? roles.get(g.role) ?? null : null, createdById: actor.id })),
        });
      }
    });
    const after = await this.get(actor, userId);
    await this.audit.logTenant(actor, {
      action: AuditAction.UPDATE,
      entityType: 'USER_SHOP_ACCESS',
      entityId: userId,
      oldValues: { grants: before.grants.map(({ shopId, role }) => ({ shopId, role })) },
      newValues: { grants: after.grants.map(({ shopId, role }) => ({ shopId, role })) },
    });
    return after;
  }
}
