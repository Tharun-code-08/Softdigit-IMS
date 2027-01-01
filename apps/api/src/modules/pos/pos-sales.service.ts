import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { shopToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import type { ListPosSalesDto } from './dto/pos-sales.dto';

/** The bills of a shop's till, one day at a time, so that one can be opened and printed again. */
@Injectable()
export class PosSalesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Newest first. `meta.date` is the day listed. */
  async list(user: RequestUser, query: ListPosSalesDto) {
    const shopId = query.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('shopId is required');
    await verifyShopInTenant(this.prisma, user, shopId);
    const date = query.date ? new Date(query.date) : await shopToday(this.prisma, shopId);
    const take = clampTake(query.take);
    const where: Prisma.InvoiceHeaderWhereInput = { shopId, fromTill: true, invoiceDate: date };
    // A sale knows its till by its shift only. One without a shift may be this till's, so it is not left out.
    if (query.posProfileId) where.OR = [{ posShift: { posProfileId: query.posProfileId } }, { posShiftId: null }];

    const rows = await this.prisma.invoiceHeader.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      select: {
        id: true,
        invoiceNumber: true,
        createdAt: true,
        totalValue: true,
        creditedValue: true,
        status: true,
        walkInName: true,
        customer: { select: { customerName: true } },
        payments: { where: { reversedAt: null }, select: { method: true }, orderBy: { receiptNumber: 'asc' } },
        posShift: { select: { posProfile: { select: { id: true, name: true } } } },
      },
    });
    const { items, meta } = buildMeta(rows, take);
    return {
      data: items.map(({ walkInName, customer, payments, posShift, ...sale }) => ({
        ...sale,
        buyer: walkInName ?? customer.customerName,
        methods: [...new Set(payments.map((payment) => payment.method).filter((method): method is string => Boolean(method)))],
        till: posShift?.posProfile ?? null,
      })),
      meta: { ...meta, date: date.toISOString().slice(0, 10) },
    };
  }
}
