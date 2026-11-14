import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, CostCenter, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestUser } from '../../../common/types/request-user';
import { AuditService } from '../../audit/audit.service';
import { assertBooksSetUp } from '../core/books-guards';
import type { CreateCostCenterDto } from './dto/cost-center.dto';

@Injectable()
export class CostCenterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** A group for the company with one cost center per active shop, so each shop has its own P&L from day one. */
  async seedForShops(tx: Prisma.TransactionClient, companyId: string, userId: string): Promise<number> {
    const company = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { companyName: true } });
    const shops = await tx.shop.findMany({
      where: { companyId, isActive: true },
      select: { id: true, shopNumber: true, shopName: true },
      orderBy: { shopNumber: 'asc' },
    });
    const root = await tx.costCenter.create({
      data: { companyId, code: 'MAIN', name: company.companyName, isGroup: true, createdById: userId },
    });
    if (shops.length) {
      await tx.costCenter.createMany({
        data: shops.map((shop) => ({
          companyId,
          code: shop.shopNumber,
          name: shop.shopName,
          parentId: root.id,
          shopId: shop.id,
          createdById: userId,
        })),
      });
    }
    return shops.length + 1;
  }

  list(companyId: string) {
    return this.prisma.costCenter.findMany({ where: { companyId }, orderBy: { code: 'asc' } });
  }

  async create(user: RequestUser, companyId: string, dto: CreateCostCenterDto) {
    return this.prisma.$transaction(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      const parent = await tx.costCenter.findFirst({ where: { id: dto.parentId, companyId } });
      if (!parent) throw new NotFoundException('Parent cost center not found');
      if (!parent.isGroup) throw new BadRequestException('A cost center can only be added under a group');
      if (dto.shopId) {
        const shop = await tx.shop.findFirst({ where: { id: dto.shopId, companyId }, select: { id: true } });
        if (!shop) throw new BadRequestException('Shop not found in this company');
      }
      let created: CostCenter;
      try {
        created = await tx.costCenter.create({
          data: {
            companyId,
            code: dto.code.trim(),
            name: dto.name.trim(),
            parentId: parent.id,
            isGroup: dto.isGroup ?? false,
            shopId: dto.shopId ?? null,
            createdById: user.id,
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException(`Cost center code ${dto.code.trim()} is already used`);
        }
        throw error;
      }
      await this.audit.logTenant(
        user,
        { action: AuditAction.CREATE, entityType: 'COST_CENTER', entityId: created.id, newValues: { code: created.code, name: created.name } },
        tx,
      );
      return created;
    });
  }
}
