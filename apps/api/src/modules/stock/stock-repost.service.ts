import { Injectable, Logger } from '@nestjs/common';
import { CostingMethod, Prisma, StockRepostStatus, TransactionType } from '@prisma/client';
import { roundMoney } from '../../common/utils/money';
import { shopToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { DocumentVoucherService, type VoucherLine } from '../accounting/posting/document-voucher.service';
import { StockService } from './stock.service';
import { replayCosts, repostAccount } from './stock-repost';

const ZERO = new Prisma.Decimal(0);

export type StockRepostRow = {
  id: string;
  shop: { id: string; shopName: string };
  product: { id: string; productCode: string; description: string };
  fromDate: string;
  status: StockRepostStatus;
  difference: string | null;
  error: string | null;
  processedAt: string | null;
  createdAt: string;
};

/**
 * B3.6: stock revaluation after earlier-dated entries. A movement posted dated before later ones queues a repost
 * request for its shop and product (stock_ledger trigger). Processing one replays the pair's movements in date order
 * (stock-repost.ts) and posts the difference between the replayed and the book value as a value-only REVALUATION
 * row dated the repost day, with a voucher moving it between Stock In Hand and the accounts the outflows were
 * charged to. Existing ledger rows are never changed (D14); the average cost and FIFO layers follow the result.
 */
@Injectable()
export class StockRepostService {
  private readonly logger = new Logger(StockRepostService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly vouchers: DocumentVoucherService,
  ) {}

  async list(companyId: string, status?: StockRepostStatus): Promise<StockRepostRow[]> {
    const rows = await this.prisma.stockRepostRequest.findMany({
      where: { companyId, ...(status ? { status } : {}) },
      orderBy: [{ createdAt: 'desc' }],
      take: 100,
      include: { shop: { select: { id: true, shopName: true } }, product: { select: { id: true, productCode: true, description: true } } },
    });
    return rows.map((r) => ({
      id: r.id,
      shop: r.shop,
      product: r.product,
      fromDate: r.fromDate.toISOString().slice(0, 10),
      status: r.status,
      difference: r.difference?.toFixed(2) ?? null,
      error: r.error,
      processedAt: r.processedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** Companies with requests waiting (read with system access by the job). */
  async companiesWithPending(): Promise<string[]> {
    const rows = await this.prisma.stockRepostRequest.findMany({ where: { status: StockRepostStatus.PENDING }, select: { companyId: true }, distinct: ['companyId'] });
    return rows.map((r) => r.companyId);
  }

  /** Processes every waiting request of the company, oldest first. A failure is recorded on its request and the rest go on. */
  async runPending(companyId: string, userId: string | null = null): Promise<{ done: number; failed: number; revalued: number }> {
    const pending = await this.prisma.stockRepostRequest.findMany({ where: { companyId, status: StockRepostStatus.PENDING }, orderBy: { createdAt: 'asc' }, select: { id: true }, take: 500 });
    const result = { done: 0, failed: 0, revalued: 0 };
    for (const { id } of pending) {
      try {
        const difference = await this.process(id, userId);
        if (difference === null) continue;
        result.done += 1;
        if (!difference.eq(0)) result.revalued += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Stock repost ${id} failed: ${message}`);
        await this.prisma.stockRepostRequest.update({ where: { id }, data: { status: StockRepostStatus.FAILED, error: message.slice(0, 1000), processedAt: new Date() } });
        result.failed += 1;
      }
    }
    return result;
  }

  /** A failed request back in the queue. */
  async retry(companyId: string, id: string) {
    const updated = await this.prisma.stockRepostRequest.updateMany({ where: { id, companyId, status: StockRepostStatus.FAILED }, data: { status: StockRepostStatus.PENDING, error: null, processedAt: null } });
    return { id, retried: updated.count === 1 };
  }

  /**
   * Replays one request's shop and product and posts the difference. Returns it, or null when the request is no
   * longer waiting. Runs under the (shop, product) advisory lock the ledger trigger takes, so no movement of the pair
   * posts meanwhile.
   */
  async process(requestId: string, userId: string | null = null): Promise<Prisma.Decimal | null> {
    return this.prisma.$transaction(
      async (tx) => {
        const request = await tx.stockRepostRequest.findUnique({ where: { id: requestId } });
        if (!request || request.status !== StockRepostStatus.PENDING) return null;
        const { shopId, productId } = request;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${shopId}::text || ':' || ${productId}::text))`;

        const shop = await tx.shop.findUniqueOrThrow({ where: { id: shopId }, select: { costingMethod: true } });
        const method = shop.costingMethod ?? CostingMethod.AVERAGE;
        const rows = await tx.stockLedger.findMany({
          where: { shopId, productId },
          select: { id: true, transactionType: true, transactionDate: true, createdAt: true, inQty: true, outQty: true, value: true },
        });
        const replay = replayCosts(rows, method);
        const summary = await tx.stockSummary.findUnique({ where: { shopId_productId: { shopId, productId } }, select: { stockValue: true } });
        const difference = roundMoney(replay.value.sub(summary?.stockValue ?? ZERO));

        if (!difference.eq(0)) {
          const today = await shopToday(tx, shopId);
          const reference = `REPOST-${requestId.slice(0, 8).toUpperCase()}`;
          await this.stock.postMovement(tx, {
            type: TransactionType.REVALUATION,
            ref: reference,
            date: today,
            shopId,
            productId,
            inQty: 0,
            outQty: 0,
            value: difference,
            remarks: `Revalued after a movement dated ${request.fromDate.toISOString().slice(0, 10)}`,
            sourceType: 'STOCK_REPOST',
            sourceId: requestId,
            userId,
            idempotencyKey: `repost:${requestId}`,
          });

          // Each outflow's share goes back to the account it was charged to; anything left (an earlier revaluation
          // the replay worked out again) to Cost of Goods Sold.
          const byAccount = new Map<string, Prisma.Decimal>();
          for (const row of rows) {
            const cost = replay.costs.get(row.id);
            if (!cost) continue;
            const share = roundMoney(new Prisma.Decimal(row.value ?? 0).sub(cost));
            if (share.eq(0)) continue;
            const key = repostAccount(row.transactionType);
            byAccount.set(key, (byAccount.get(key) ?? ZERO).add(share));
          }
          const shared = [...byAccount.values()].reduce((a, v) => a.add(v), ZERO);
          byAccount.set('cost_of_goods_sold', (byAccount.get('cost_of_goods_sold') ?? ZERO).add(difference.sub(shared)));
          const lines: VoucherLine[] = [{ key: 'stock_in_hand', shopId, amount: difference }];
          for (const [key, amount] of byAccount) lines.push({ key: key as VoucherLine['key'], shopId, amount: amount.neg() });
          await this.vouchers.post(tx, {
            shopId,
            sourceType: 'STOCK_REPOST',
            sourceId: requestId,
            sourceEvent: 'POST',
            postingDate: today,
            reference,
            description: `Stock revalued after a movement dated ${request.fromDate.toISOString().slice(0, 10)}`,
            createdById: userId,
            lines,
          });
        }

        // The average and the FIFO layers follow the replayed costs.
        await tx.$executeRaw`UPDATE stock_summary SET avg_cost = ROUND(stock_value / current_stock, 4), updated_at = now() WHERE shop_id = ${shopId}::uuid AND product_id = ${productId}::uuid AND current_stock > 0`;
        if (method === CostingMethod.FIFO) {
          const left = new Map(replay.layers.map((l) => [l.ledgerId, l]));
          const existing = await tx.costLayer.findMany({ where: { shopId, productId, ledgerId: { not: null } }, select: { id: true, ledgerId: true } });
          for (const layer of existing) {
            const l = left.get(layer.ledgerId!);
            await tx.costLayer.update({ where: { id: layer.id }, data: l ? { qtyRemaining: l.qty, unitCost: l.unitCost.toDecimalPlaces(4) } : { qtyRemaining: ZERO } });
          }
        }

        await tx.stockRepostRequest.update({ where: { id: requestId }, data: { status: StockRepostStatus.DONE, difference, error: null, processedAt: new Date() } });
        return difference;
      },
      { timeout: 60_000 },
    );
  }
}
