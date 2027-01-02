import { ConflictException } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsNumber, IsUUID } from 'class-validator';
import { takeTurn } from '../utils/idempotency';
import { goodsOnTheWay } from './on-the-way';

export const ORDERED_MEANWHILE = 'ORDERED_MEANWHILE';

/** What somebody was shown of a product when they decided to order it because it is low. */
export class LowStockSeenDto {
  @ApiProperty()
  @IsUUID()
  productId!: string;

  /** Its stock in the shop, with what was on order and asked for: in the stock unit. It can be below zero. */
  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  quantity!: number;
}

/** Smaller than any quantity that is kept: what came over the wire was added up in numbers. */
const NOTHING = new Prisma.Decimal('0.00005');

/**
 * Refuses to order what is low a second time. When there is more of a product by now than the person was shown, in stock or on the way, somebody else has
 * ordered it, asked for it or received it since. `field`: where the quantity stands in a line, so that the line is marked.
 *
 * To be asked in the transaction that saves the order, after a repeat of the same request was answered. Two people at once come one after the other, also when one
 * orders and the other only asks for it, and the second sees what the first has saved.
 */
export async function assertNotOrderedMeanwhile(
  tx: Prisma.TransactionClient,
  { shopId, seen = [], items, field }: { shopId: string; seen?: readonly LowStockSeenDto[]; items: ReadonlyArray<{ productId?: string }>; field: 'orderQty' | 'quantity' },
): Promise<void> {
  const asked = seen.filter(({ productId }) => items.some((item) => item.productId === productId));
  if (!asked.length) return;
  await takeTurn(tx, `order-low-stock:${shopId}`);
  const productIds = [...new Set(asked.map(({ productId }) => productId))];
  const onTheWay = await goodsOnTheWay(tx, [shopId], productIds);
  const rows = await tx.$queryRaw<Array<{ id: string; description: string; stock: Prisma.Decimal }>>(Prisma.sql`
    SELECT p.id::text AS id, p.description,
           COALESCE((SELECT SUM(sl.in_qty) - SUM(sl.out_qty) FROM stock_ledger sl WHERE sl.shop_id = ${shopId}::uuid AND sl.product_id = p.id), ss.current_stock, 0) AS stock
    FROM products p
    LEFT JOIN stock_summary ss ON ss.shop_id = ${shopId}::uuid AND ss.product_id = p.id
    WHERE p.id = ANY(${productIds}::uuid[])
  `);
  const more = rows.flatMap(({ id, description, stock }) => {
    const { onOrder, requested } = onTheWay(id, shopId);
    const coming = onOrder.add(requested);
    const shown = asked.find(({ productId }) => productId === id)!.quantity;
    if (coming.add(stock).sub(shown).lte(NOTHING)) return [];
    return [{ id, description, path: `items.${items.findIndex(({ productId }) => productId === id)}.${field}`, message: `There is more of it by now: ${Number(stock)} in stock, and ${Number(coming)} ordered or asked for` }];
  });
  if (!more.length) return;
  throw new ConflictException({
    code: ORDERED_MEANWHILE,
    message: `${more.map(({ description }) => description).join(', ')}: ordered, asked for or received since you looked.`,
    details: more.map(({ path, message }) => ({ path, message })),
  });
}
