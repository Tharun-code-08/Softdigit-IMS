import { BadRequestException, Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createDefaultLocation } from './default-location';
import { MembershipStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { accessibleShopIds, companyShopsWhere, isShopScopedRole } from '../../common/utils/shop-scope';
import { repairOrphanShopsForUser } from '../../common/utils/shop-access';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { CreateShopDto } from './dto/create-shop.dto';
import { UpdateShopDto } from './dto/update-shop.dto';
import { SubscriptionService } from '../billing/subscription.service';
import { BrandingProfileService } from '../../common/branding/branding-profile.service';
import { BrandingResolverService } from '../../common/branding/branding-resolver.service';
import type { UpdateBrandingProfileDto } from '../../common/branding/dto/update-branding-profile.dto';

/**
 * The company fields a shop carries: the same in the list, in detail and in what create and update return.
 * Never the whole row, which also holds billing and platform columns that are not for a tenant's users.
 */
const SHOP_COMPANY_SELECT = {
  id: true,
  companyCode: true,
  companyName: true,
  address: true,
  brandingProfileId: true,
  isActive: true,
  subscriptionPlan: true,
  subscriptionStatus: true,
} satisfies Prisma.CompanySelect;

@Injectable()
export class ShopsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionService,
    private readonly branding: BrandingProfileService,
    private readonly brandingResolver: BrandingResolverService,
  ) {}

  /** Attach orphaned plants (missing company) to the creator's organisation. */
  private async repairOrphanShops(user: RequestUser) {
    await repairOrphanShopsForUser(this.prisma, user);
  }

  private assertOwnCompany(user: RequestUser, companyId: string | null | undefined) {
    if (companyId && companyId !== user.companyId) {
      throw new ForbiddenException('Shops can only belong to your own organisation');
    }
  }

  private async assertPlantAccess(user: RequestUser, shopId: string) {
    // B6.1a-3: other shops' details (address, contacts, tax id) are not for shop-scoped roles.
    if (user.companyId && isShopScopedRole(user.role) && !accessibleShopIds(user).includes(shopId)) {
      throw new ForbiddenException('Shop scope mismatch');
    }
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: { id: true, companyId: true, createdById: true },
    });
    if (!shop) throw new NotFoundException('Shop not found');

    if (user.companyId && shop.companyId === user.companyId) return;
    if (!shop.companyId && shop.createdById === user.id) return;
    if (!shop.companyId && shop.createdById && user.companyId) {
      // A shop not yet tied to a company, made by someone who works here.
      const creator = await this.prisma.companyMembership.findUnique({
        where: { userId_companyId: { userId: shop.createdById, companyId: user.companyId } },
        select: { status: true },
      });
      if (creator?.status === MembershipStatus.ACTIVE) return;
    }

    const allowed = companyShopsWhere(user);
    const visible = await this.prisma.shop.findFirst({
      where: { id: shopId, ...allowed },
      select: { id: true },
    });
    if (!visible) {
      throw new NotFoundException('Shop not found');
    }
  }

  private async purgeUnusedStorageLocations(shopId: string) {
    const locations = await this.prisma.storageLocation.findMany({
      where: { shopId },
      select: { id: true },
    });
    if (!locations.length) return;
    const ids = { in: locations.map((location) => location.id) };
    const [plants, receipts, from, to] = await Promise.all([
      this.prisma.productPlant.groupBy({ by: ['storageLocationId'], where: { storageLocationId: ids } }),
      this.prisma.goodsReceiptItem.groupBy({ by: ['storageLocationId'], where: { storageLocationId: ids } }),
      this.prisma.stockTransferHeader.groupBy({ by: ['fromStorageLocationId'], where: { fromStorageLocationId: ids } }),
      this.prisma.stockTransferHeader.groupBy({ by: ['toStorageLocationId'], where: { toStorageLocationId: ids } }),
    ]);
    const used = new Set([
      ...plants.map((row) => row.storageLocationId),
      ...receipts.map((row) => row.storageLocationId),
      ...from.map((row) => row.fromStorageLocationId),
      ...to.map((row) => row.toStorageLocationId),
    ]);
    const unused = locations.filter((location) => !used.has(location.id)).map((location) => location.id);
    if (unused.length) await this.prisma.storageLocation.deleteMany({ where: { id: { in: unused } } });
  }

  async list(user: RequestUser, query: { is_active?: boolean; cursor?: string; take?: number }) {
    await this.repairOrphanShops(user);
    const take = clampTake(query.take);
    const where: Prisma.ShopWhereInput = {
      ...companyShopsWhere(user),
    };
    if (query.is_active !== undefined) where.isActive = query.is_active;

    const rows = await this.prisma.shop.findMany({
      where,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: { id: 'asc' },
      select: {
        id: true,
        shopNumber: true,
        shopName: true,
        taxId: true,
        // Its GST state when it has no GSTIN of its own (the place-of-supply pickers compare against it).
        gstRegistration: { select: { stateCode: true } },
        address: true,
        contactPerson: true,
        mobile: true,
        email: true,
        companyId: true,
        brandingProfileId: true,
        isActive: true,
        costingMethod: true,
        functionalCurrency: true,
        createdAt: true,
        updatedAt: true,
        company: { select: SHOP_COMPANY_SELECT },
      },
    });
    const { items, meta } = buildMeta(rows, take);
    return { data: items, meta };
  }

  async create(user: RequestUser, dto: CreateShopDto) {
    await this.repairOrphanShops(user);
    // A shop always joins the caller's own company; a client-supplied
    // companyId is only accepted when it names that same company.
    this.assertOwnCompany(user, dto.companyId);
    const companyId = user.companyId ?? undefined;
    // Check the plan limit and create in one transaction, so concurrent creates can't both pass.
    return this.prisma.$transaction(async (tx) => {
      if (companyId) await this.subscriptions.assertWarehouseLimit(companyId, tx);
      const shop = await tx.shop.create({
        data: {
          shopNumber: dto.shopNumber,
          shopName: dto.shopName,
          taxId: dto.taxId ?? null,
          address: dto.address,
          contactPerson: dto.contactPerson,
          mobile: dto.mobile,
          email: dto.email.toLowerCase().trim(),
          companyId,
          isActive: dto.isActive ?? true,
          createdById: user.id,
        },
        include: { company: { select: SHOP_COMPANY_SELECT } },
      });
      await createDefaultLocation(tx, shop.id, user.id);
      return shop;
    });
  }

  async get(user: RequestUser, id: string) {
    await this.assertPlantAccess(user, id);
    const shop = await this.prisma.shop.findUnique({ where: { id }, include: { company: { select: SHOP_COMPANY_SELECT } } });
    if (!shop) throw new NotFoundException('Shop not found');
    return shop;
  }

  async update(user: RequestUser, id: string, dto: UpdateShopDto) {
    await this.assertPlantAccess(user, id);
    this.assertOwnCompany(user, dto.companyId);
    const current = await this.get(user, id);
    const updated = await this.prisma.shop.update({
      where: { id },
      data: {
        shopNumber: dto.shopNumber,
        shopName: dto.shopName,
        taxId: dto.taxId,
        address: dto.address,
        contactPerson: dto.contactPerson,
        mobile: dto.mobile,
        email: dto.email?.toLowerCase().trim(),
        isActive: dto.isActive,
        updatedById: user.id,
      },
      include: { company: { select: SHOP_COMPANY_SELECT } },
    });
    const hasBrandingChange =
      (dto.shopName !== undefined && dto.shopName !== current.shopName) ||
      (dto.address !== undefined && dto.address !== current.address) ||
      (dto.taxId !== undefined && dto.taxId !== current.taxId) ||
      (dto.email !== undefined && dto.email?.toLowerCase().trim() !== current.email) ||
      (dto.mobile !== undefined && dto.mobile !== current.mobile);
    if (hasBrandingChange) {
      await this.branding.bumpBrandingVersionForShop(id, user);
    }
    return updated;
  }

  async updateBranding(
    user: RequestUser,
    id: string,
    dto: UpdateBrandingProfileDto,
    logo?: Express.Multer.File,
  ) {
    await this.assertPlantAccess(user, id);
    await this.get(user, id);
    return this.branding.updateShopBranding(user, id, dto, logo);
  }

  async getBranding(user: RequestUser, id: string) {
    await this.assertPlantAccess(user, id);
    await this.get(user, id);
    const profile = await this.brandingResolver.resolveForShop(id);
    return {
      profile,
      health: this.brandingResolver.buildHealth(profile),
    };
  }

  /**
   * Hard-delete a plant. Refuses if the plant has any dependents
   * (product assignments, users, storage locations, transactions, ledgers,
   * cost layers, holidays, check-in rules). The recommended path for a "used" plant is the
   * isActive toggle exposed via PATCH — this method exists for true cleanup
   * of mistyped or never-used plants only.
   */
  async remove(user: RequestUser, id: string) {
    await this.assertPlantAccess(user, id);
    await this.get(user, id);

    const countBlockers = async () => {
      const [
        productPlantCount,
        storageLocCount,
        userCount,
        grCount,
        giCount,
        dmgCount,
        poCount,
        ledgerCount,
        summaryCount,
        costLayerCount,
        holidayCount,
        checkInRulesCount,
        personRulesCount,
        checkInCount,
        payrollCount,
        payslipCount,
      ] = await Promise.all([
        this.prisma.productPlant.count({ where: { shopId: id } }),
        this.prisma.storageLocation.count({ where: { shopId: id } }),
        // People whose home shop here it is.
        this.prisma.companyMembership.count({ where: { defaultShopId: id, status: { in: [MembershipStatus.ACTIVE, MembershipStatus.SUSPENDED] } } }),
        this.prisma.goodsReceiptHeader.count({ where: { shopId: id } }),
        this.prisma.goodsIssueHeader.count({ where: { shopId: id } }),
        this.prisma.damagedStock.count({ where: { shopId: id } }),
        this.prisma.purchaseOrderHeader.count({ where: { shopId: id } }),
        this.prisma.stockLedger.count({ where: { shopId: id } }),
        this.prisma.stockSummary.count({ where: { shopId: id } }),
        this.prisma.costLayer.count({ where: { shopId: id } }),
        this.prisma.hrHolidayShop.count({ where: { shopId: id } }),
        // The row itself stays once it is there; HR can only empty it.
        this.prisma.hrShopRules.count({ where: { shopId: id, OR: [{ latitude: { not: null } }, { attendanceFrom: { not: null } }] } }),
        this.prisma.hrPersonCheckInShop.count({ where: { shopId: id } }),
        this.prisma.hrPunch.count({ where: { shopId: id } }),
        this.prisma.hrPayroll.count({ where: { defaultShopId: id } }),
        // The entries of a run name the shops in which its people were.
        this.prisma.payslip.count({ where: { OR: [{ shopDays: { array_contains: [{ shopId: id }] } }, { run: { adminShopId: id } }] } }),
      ]);

      const blockers: string[] = [];
      if (productPlantCount > 0) blockers.push('product assignments');
      if (storageLocCount > 0) blockers.push('storage locations');
      if (userCount > 0) blockers.push('users');
      if (grCount + giCount + dmgCount + poCount > 0) blockers.push('transactions');
      if (ledgerCount + summaryCount + costLayerCount > 0) blockers.push('stock history');
      if (holidayCount > 0) blockers.push('holidays');
      if (checkInRulesCount + personRulesCount > 0) blockers.push('check-in rules');
      if (checkInCount > 0) blockers.push('check-ins');
      if (payrollCount > 0) blockers.push('payroll settings');
      if (payslipCount > 0) blockers.push('payroll runs');
      return blockers;
    };

    let blockers = await countBlockers();
    if (blockers.length === 1 && blockers[0] === 'storage locations') {
      await this.purgeUnusedStorageLocations(id);
      blockers = await countBlockers();
    }

    if (blockers.length > 0) {
      throw new BadRequestException(
        `Cannot delete this plant — it still has ${blockers.join(', ')}. ` +
          'Deactivate the plant instead to keep its history intact.',
      );
    }

    try {
      await this.prisma.shop.delete({ where: { id } });
      return { ok: true };
    } catch (err) {
      // Catch any unforeseen FK reference (e.g. RFQ, contracts, quotations)
      // and translate it into a friendly "deactivate instead" message rather
      // than leaking a Prisma error to the client.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw new BadRequestException(
          'Cannot delete this plant — it is still referenced by other records. ' +
            'Deactivate the plant instead.',
        );
      }
      throw err;
    }
  }
}
