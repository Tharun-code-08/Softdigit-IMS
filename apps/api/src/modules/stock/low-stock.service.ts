import { Injectable, Logger, Optional } from '@nestjs/common';
import { DeliveryChannel, Prisma } from '@prisma/client';
import { OutboxService } from '../../common/event-platform/outbox.service';
import { MetricsService } from '../../common/observability/metrics.service';
import { isWriteConflict } from '../../common/utils/serializable-tx';

/** What a document took out of one shop. */
export type StockLeft = {
  shopId: string;
  /** Who posted the document; null for a system posting. */
  userId: string | null;
  document: { type: string; number: string };
  /** What left, net over the whole document. A product may stand here more than once. */
  left: ReadonlyArray<{ productId: string; quantity: Prisma.Decimal | number }>;
};

type LowRow = { product_id: string; product_name: string; uom: string; minimum: Prisma.Decimal; stock: Prisma.Decimal; shop_name: string; company_id: string };

/**
 * Tells once when a document takes a product to its minimum in a shop, or below it: one event for each product, which the
 * notification engine and the webhooks read (`stock.fell-below-minimum`).
 *
 * Every posting that lowers stock because something was sold, used, moved or lost calls `announce` once, at its end and in its
 * own transaction, with everything the document took. It is not part of the single stock movement: some documents take goods
 * in and out again, and a count of many products tells it once. low-stock.flows.spec.ts names every posting and whether it tells.
 */
@Injectable()
export class LowStockService {
  private readonly logger = new Logger(LowStockService.name);

  constructor(
    private readonly outbox: OutboxService,
    /** Absent in hand-built unit tests. */
    @Optional() private readonly metrics?: MetricsService,
  ) {}

  /**
   * Never stops the posting: what fails here is undone by itself, logged and counted. Only a conflict between two
   * transactions goes on, as the caller then does its work again.
   */
  async announce(tx: Prisma.TransactionClient, posted: StockLeft): Promise<void> {
    const left = this.byProduct(posted.left);
    if (!left.size) return;
    await tx.$executeRawUnsafe('SAVEPOINT sp_low_stock');
    try {
      await this.tell(tx, posted, left);
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT sp_low_stock');
    } catch (error) {
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_low_stock');
      if (isWriteConflict(error)) throw error;
      this.metrics?.notificationDeliveries.inc({ channel: DeliveryChannel.IN_APP, outcome: 'FAILED' });
      this.logger.error(`Low stock after ${posted.document.type} ${posted.document.number} was not told: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private byProduct(lines: StockLeft['left']): Map<string, Prisma.Decimal> {
    const left = new Map<string, Prisma.Decimal>();
    for (const { productId, quantity } of lines) left.set(productId, (left.get(productId) ?? new Prisma.Decimal(0)).add(quantity));
    return left;
  }

  private async tell(tx: Prisma.TransactionClient, { shopId, userId, document }: StockLeft, left: ReadonlyMap<string, Prisma.Decimal>): Promise<void> {
    const low = await tx.$queryRaw<LowRow[]>(Prisma.sql`
      SELECT p.id::text AS product_id, p.description AS product_name, p.uom, pp.min_stock_level AS minimum, s.current_stock AS stock,
             shop.shop_name, shop.company_id::text AS company_id
      FROM product_plants pp
      JOIN products p ON p.id = pp.product_id AND p.is_active
      JOIN shops shop ON shop.id = pp.shop_id AND shop.company_id IS NOT NULL
      JOIN stock_summary s ON s.shop_id = pp.shop_id AND s.product_id = pp.product_id
      WHERE pp.shop_id = ${shopId}::uuid AND pp.product_id = ANY(${[...left.keys()]}::uuid[])
        AND pp.is_active AND pp.min_stock_level > 0 AND s.current_stock <= pp.min_stock_level
      ORDER BY p.description, p.id
    `);
    // Only what this document took over the line. What was low before is told already.
    const crossed = low.filter((row) => new Prisma.Decimal(row.stock).add(left.get(row.product_id) ?? 0).gt(row.minimum));
    for (const [index, row] of crossed.entries()) {
      const stock = Number(row.stock);
      await this.outbox.emit(tx, {
        eventType: 'stock.fell-below-minimum',
        eventVersion: 1,
        aggregateType: 'Product',
        aggregateId: row.product_id,
        companyId: row.company_id,
        actorId: userId,
        payload: {
          productId: row.product_id,
          productName: row.product_name,
          shopId,
          critical: stock <= 0,
          currentStock: stock,
          shopName: row.shop_name,
          minStock: Number(row.minimum),
          uom: row.uom,
          document,
          together: crossed.length,
          isFirst: index === 0,
        },
      });
    }
  }
}
