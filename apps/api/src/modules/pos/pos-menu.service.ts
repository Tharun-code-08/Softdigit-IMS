import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import type { PosMenuItemDto, SavePosMenuDto } from './dto/pos-menu.dto';

export type PosMenuView = { items: PosMenuItemDto[]; version: number };

/**
 * The canteen menu a branch sells at its till (Guest house template): its own items and prices, the same on every
 * computer of the branch. A save names the version it was made on, so two computers never undo each other's change.
 */
@Injectable()
export class PosMenuService {
  constructor(private readonly prisma: PrismaService) {}

  /** The branch's menu, or null when none was saved yet (an empty menu is a saved one). */
  async get(user: RequestUser, shopId: string): Promise<PosMenuView | null> {
    const companyId = requireCompanyId(user);
    await verifyShopInTenant(this.prisma, user, shopId);
    const menu = await this.prisma.posMenu.findFirst({ where: { shopId, companyId }, select: { items: true, version: true } });
    return menu ? { items: menu.items as unknown as PosMenuItemDto[], version: menu.version } : null;
  }

  async save(user: RequestUser, shopId: string, dto: SavePosMenuDto): Promise<PosMenuView> {
    const companyId = requireCompanyId(user);
    await verifyShopInTenant(this.prisma, user, shopId);
    const items = dto.items.map(({ id, name, portion, price }) => ({ id, name: name.trim(), portion: portion.trim(), price }));
    if (dto.expectedVersion === 0) {
      await this.prisma.posMenu.create({ data: { companyId, shopId, items, updatedById: user.id } }).catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw changedElsewhere();
        throw error;
      });
      return { items, version: 1 };
    }
    const { count } = await this.prisma.posMenu.updateMany({
      where: { shopId, companyId, version: dto.expectedVersion },
      data: { items, version: { increment: 1 }, updatedById: user.id },
    });
    if (!count) throw changedElsewhere();
    return { items, version: dto.expectedVersion + 1 };
  }
}

const changedElsewhere = () => new ConflictException("This branch's menu was changed on another computer. Load it again and repeat the change.");
