import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { roundMoney } from '../../common/utils/money';
import { assertShopScope, requireCompanyId, shopListWhere } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import type { ListPriceUpdatesDto } from './dto/list-price-updates.dto';

function dayOf(value: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  // 31 February parses to March: refuse it rather than filter on another day.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new BadRequestException(`${value} is not a date`);
  return date;
}

const NEWEST = [{ changedOn: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }] satisfies Prisma.ProductPriceUpdateOrderByWithRelationInput[];
/** The order's lines, to tell how much was ordered at the new price. */
const ORDERED = { select: { productId: true, orderQty: true, rate: true } } satisfies Prisma.PurchaseOrderHeader$itemsArgs;

type Ordered = { productId: string; oldPrice: Prisma.Decimal; newPrice: Prisma.Decimal; purchaseOrder: { items: { productId: string; orderQty: Prisma.Decimal; rate: Prisma.Decimal }[] } };

/** What was ordered at the new price (in the product's stock unit), and that quantity at both prices. Null when the order no longer has such a line. */
function values(row: Ordered) {
  const lines = row.purchaseOrder.items.filter((item) => item.productId === row.productId && item.rate.equals(row.newPrice));
  if (!lines.length) return null;
  const quantity = lines.reduce((sum, item) => sum.add(item.orderQty), new Prisma.Decimal(0));
  const oldValue = roundMoney(quantity.mul(row.oldPrice));
  const newValue = roundMoney(quantity.mul(row.newPrice));
  return { quantity, oldValue, newValue, valueChange: newValue.sub(oldValue) };
}

@Injectable()
export class PriceUpdatesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Prices that differed on confirmed orders, newest first or by how much they changed the value, with how many went up and down for the same filters. */
  async list(user: RequestUser, query: ListPriceUpdatesDto) {
    if (query.shop_id) assertShopScope(user, query.shop_id);
    if (query.from && query.to && query.from > query.to) throw new BadRequestException('The from date is after the to date');
    const limit = query.limit ?? 50;
    const page = query.page ?? 1;
    const term = query.search?.trim();
    const contains = { contains: term, mode: 'insensitive' as const };
    const base: Prisma.ProductPriceUpdateWhereInput = {
      companyId: requireCompanyId(user),
      shop: shopListWhere(user),
      ...(query.shop_id ? { shopId: query.shop_id } : {}),
      ...(query.from || query.to ? { changedOn: { ...(query.from ? { gte: dayOf(query.from) } : {}), ...(query.to ? { lte: dayOf(query.to) } : {}) } } : {}),
      ...(term
        ? { OR: [{ product: { description: contains } }, { product: { productCode: contains } }, { purchaseOrder: { poNumber: contains } }, { purchaseOrder: { supplier: contains } }, { purchaseOrder: { oneTimeSupplierName: contains } }] }
        : {}),
    };
    const old = this.prisma.productPriceUpdate.fields.oldPrice;
    const up: Prisma.ProductPriceUpdateWhereInput = { AND: [base, { newPrice: { gt: old } }] };
    const down: Prisma.ProductPriceUpdateWhereInput = { AND: [base, { newPrice: { lt: old } }] };
    const where = query.direction === 'up' ? up : query.direction === 'down' ? down : base;
    const ids = query.sort === 'change' ? await this.byChange(where, (page - 1) * limit, limit) : null;
    const [found, increased, decreased] = await this.prisma.$transaction([
      this.prisma.productPriceUpdate.findMany({
        where: ids ? { id: { in: ids } } : where,
        skip: ids ? 0 : (page - 1) * limit,
        take: limit,
        orderBy: NEWEST,
        include: {
          product: { select: { id: true, productCode: true, description: true, uom: true } },
          shop: { select: { id: true, shopName: true } },
          purchaseOrder: { select: { id: true, poNumber: true, supplier: true, oneTimeSupplierName: true, status: true, items: ORDERED } },
        },
      }),
      this.prisma.productPriceUpdate.count({ where: up }),
      this.prisma.productPriceUpdate.count({ where: down }),
    ]);
    const rows = ids ? [...found].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)) : found;
    const total = query.direction === 'up' ? increased : query.direction === 'down' ? decreased : increased + decreased;
    return {
      data: rows.map((row) => {
        const value = values(row);
        return {
          id: row.id,
          changedOn: row.changedOn.toISOString().slice(0, 10),
          oldPrice: Number(row.oldPrice),
          newPrice: Number(row.newPrice),
          quantity: value && Number(value.quantity),
          oldValue: value && Number(value.oldValue),
          newValue: value && Number(value.newValue),
          valueChange: value && Number(value.valueChange),
          product: row.product,
          shop: row.shop,
          purchaseOrder: {
            id: row.purchaseOrder.id,
            poNumber: row.purchaseOrder.poNumber,
            supplier: row.purchaseOrder.oneTimeSupplierName ?? row.purchaseOrder.supplier,
            status: row.purchaseOrder.status,
          },
        };
      }),
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)), increased, decreased },
    };
  }

  /** One page's ids, the biggest rise in value first and the biggest fall last. The value is worked out from the order's lines, so it is sorted here. */
  private async byChange(where: Prisma.ProductPriceUpdateWhereInput, skip: number, take: number): Promise<string[]> {
    const rows = await this.prisma.productPriceUpdate.findMany({
      where,
      orderBy: NEWEST,
      select: { id: true, productId: true, oldPrice: true, newPrice: true, purchaseOrder: { select: { items: ORDERED } } },
    });
    return rows
      .map((row) => ({ id: row.id, change: values(row)?.valueChange ?? new Prisma.Decimal(0) }))
      .sort((a, b) => b.change.cmp(a.change))
      .slice(skip, skip + take)
      .map((row) => row.id);
  }
}
