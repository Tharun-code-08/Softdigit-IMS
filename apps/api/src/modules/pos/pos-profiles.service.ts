import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PosShiftStatus, PriceListKind, Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreatePosProfileDto, UpdatePosProfileDto } from './dto/pos-profile.dto';

/** The standard methods a till offers when its profile names none (as before profiles). */
export const STANDARD_POS_METHODS = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER'];

/**
 * B4a: POS profiles, a shop's tills. Each sells from a price list (in place of the shop's), takes the
 * payment methods it names (the books' modes of payment once they are active), sells to a default
 * customer unless one is chosen, and prints receipts in its format.
 */
@Injectable()
export class PosProfilesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: RequestUser, shopId?: string) {
    const companyId = requireCompanyId(user);
    if (shopId) await verifyShopInTenant(this.prisma, user, shopId);
    return this.prisma.posProfile.findMany({
      where: { companyId, ...(shopId ? { shopId } : {}) },
      include: { shop: { select: { id: true, shopName: true } }, priceList: { select: { id: true, name: true } }, defaultCustomer: { select: { id: true, customerName: true, customerCode: true } } },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
  }

  async create(user: RequestUser, dto: CreatePosProfileDto) {
    const companyId = requireCompanyId(user);
    const data = await this.check(user, companyId, dto.shopId, dto);
    return this.prisma
      .$transaction(async (tx) => {
        if (dto.isDefault) await tx.posProfile.updateMany({ where: { shopId: dto.shopId, isDefault: true }, data: { isDefault: false } });
        return tx.posProfile.create({ data: { ...data, companyId, shopId: dto.shopId, name: dto.name.trim(), createdById: user.id } });
      })
      .catch(duplicate);
  }

  async update(user: RequestUser, id: string, dto: UpdatePosProfileDto) {
    const current = await this.get(user, id);
    const shopId = dto.shopId ?? current.shopId;
    if (dto.isActive === false || (dto.shopId && dto.shopId !== current.shopId)) await this.assertNoOpenShift(id, 'switching it off or moving it');
    const data = await this.check(user, current.companyId, shopId, dto);
    return this.prisma
      .$transaction(async (tx) => {
        if (dto.isDefault) await tx.posProfile.updateMany({ where: { shopId, isDefault: true, id: { not: id } }, data: { isDefault: false } });
        return tx.posProfile.update({ where: { id }, data: { ...data, shopId, name: dto.name?.trim() } });
      })
      .catch(duplicate);
  }

  async remove(user: RequestUser, id: string) {
    await this.get(user, id);
    await this.assertNoOpenShift(id, 'deleting it');
    await this.prisma.posProfile.delete({ where: { id } });
    return { id, deleted: true };
  }

  /** An active profile of the user's company, for a sale at its shop (null when none is named). */
  async forSale(user: RequestUser, id: string | undefined, shopId: string) {
    if (!id) return null;
    const profile = await this.prisma.posProfile.findFirst({ where: { id, companyId: requireCompanyId(user) } });
    if (!profile) throw new BadRequestException('That till profile does not exist');
    if (!profile.isActive) throw new BadRequestException(`The till profile “${profile.name}” is switched off`);
    if (profile.shopId !== shopId) throw new BadRequestException(`The till profile “${profile.name}” belongs to another shop`);
    return profile;
  }

  async get(user: RequestUser, id: string) {
    const profile = await this.prisma.posProfile.findFirst({ where: { id, companyId: requireCompanyId(user) } });
    if (!profile) throw new NotFoundException('Till profile not found');
    await verifyShopInTenant(this.prisma, user, profile.shopId);
    return profile;
  }

  /** B4b: a till with an open shift keeps its shop and stays on until the shift closes. */
  private async assertNoOpenShift(id: string, doing: string) {
    const open = await this.prisma.posShift.findFirst({ where: { posProfileId: id, status: PosShiftStatus.OPEN }, select: { id: true } });
    if (open) throw new BadRequestException(`This till has an open shift. Close the shift before ${doing}.`);
  }

  /** The columns after this change, with the shop, price list and customer checked. */
  private async check(user: RequestUser, companyId: string, shopId: string, dto: UpdatePosProfileDto) {
    await verifyShopInTenant(this.prisma, user, shopId);
    if (dto.priceListId) {
      const list = await this.prisma.priceList.findFirst({ where: { id: dto.priceListId, companyId }, select: { kind: true } });
      if (!list) throw new BadRequestException('The price list must belong to this company');
      if (list.kind !== PriceListKind.SELLING) throw new BadRequestException('A till sells from a selling price list');
    }
    if (dto.defaultCustomerId) {
      const customer = await this.prisma.customer.findFirst({ where: { id: dto.defaultCustomerId, shopId }, select: { id: true } });
      if (!customer) throw new BadRequestException("The default customer must be one of this shop's customers");
    }
    const methods = dto.paymentMethods?.map((m) => m.trim()).filter(Boolean);
    if (methods && new Set(methods.map((m) => m.toUpperCase())).size !== methods.length) throw new BadRequestException('A payment method is listed twice');
    return {
      priceListId: dto.priceListId === undefined ? undefined : dto.priceListId || null,
      paymentMethods: methods,
      defaultCustomerId: dto.defaultCustomerId === undefined ? undefined : dto.defaultCustomerId || null,
      receiptFormat: dto.receiptFormat,
      receiptFooter: dto.receiptFooter === undefined ? undefined : dto.receiptFooter?.trim() || null,
      isDefault: dto.isDefault,
      isActive: dto.isActive,
      requiresShift: dto.requiresShift,
    };
  }
}

function duplicate(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new BadRequestException('This shop already has a till profile with that name');
  throw error;
}
