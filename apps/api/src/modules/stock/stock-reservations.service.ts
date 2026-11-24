import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, StockReservationStatus } from '@prisma/client';

type Tx = Prisma.TransactionClient;
const ZERO = new Prisma.Decimal(0);

export type ReservationLine = { salesOrderItemId: string; productId: string; quantity: Prisma.Decimal; label?: string };

/**
 * B3.5a: stock held for confirmed sales orders (dispatch module). Each change runs inside the caller's transaction
 * under the same per-(shop, product) advisory lock the stock ledger trigger takes, and keeps
 * stock_summary.reserved_qty equal to the open reservations, which the trigger uses to refuse any outflow that would
 * take stock on hand below what is reserved. Two people reserving the last unit at once: one gets it, the other is
 * refused.
 */
@Injectable()
export class StockReservationsService {
  private async lock(tx: Tx, shopId: string, productId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${shopId} || ':' || ${productId}))`;
  }

  /** On hand and reserved for a product at a shop (read under the lock by callers that change them). */
  async balance(tx: Tx, shopId: string, productId: string) {
    const row = await tx.stockSummary.findUnique({ where: { shopId_productId: { shopId, productId } }, select: { currentStock: true, reservedQty: true } });
    const onHand = row?.currentStock ?? ZERO;
    const reserved = row?.reservedQty ?? ZERO;
    return { onHand, reserved, available: onHand.minus(reserved) };
  }

  /** Reserves each line for a sales order, or refuses (naming the line and what is available) if any is short. */
  async reserve(tx: Tx, args: { companyId: string; shopId: string; salesOrderId: string; lines: ReservationLine[] }) {
    // Lock in a stable order so two orders reserving the same products can't deadlock.
    const lines = [...args.lines].filter((l) => l.quantity.gt(0)).sort((a, b) => a.productId.localeCompare(b.productId));
    for (const line of lines) {
      await this.lock(tx, args.shopId, line.productId);
      const { onHand, reserved, available } = await this.balance(tx, args.shopId, line.productId);
      if (line.quantity.gt(available)) {
        const held = reserved.gt(0) ? ` (${reserved.toString()} of the ${onHand.toString()} on hand are reserved for other orders)` : '';
        throw new BadRequestException(`Only ${Prisma.Decimal.max(available, ZERO).toString()} of ${line.label ?? 'a product'} can be reserved at this shop${held}`);
      }
      await tx.stockReservation.upsert({
        where: { salesOrderItemId: line.salesOrderItemId },
        create: { companyId: args.companyId, shopId: args.shopId, productId: line.productId, salesOrderId: args.salesOrderId, salesOrderItemId: line.salesOrderItemId, quantity: line.quantity, reservedQuantity: line.quantity },
        update: { quantity: line.quantity, reservedQuantity: line.quantity, status: StockReservationStatus.OPEN, releasedAt: null, releaseReason: null },
      });
      await tx.stockSummary.update({ where: { shopId_productId: { shopId: args.shopId, productId: line.productId } }, data: { reservedQty: { increment: line.quantity } } });
    }
  }

  /**
   * A line was fulfilled by `quantity`: its reservation shrinks by as much (released when nothing is left), so the
   * outflow that follows can take the stock it held.
   */
  async consume(tx: Tx, salesOrderItemId: string, quantity: Prisma.Decimal) {
    const reservation = await tx.stockReservation.findUnique({ where: { salesOrderItemId }, select: { id: true, shopId: true, productId: true, quantity: true, status: true } });
    if (!reservation || reservation.status !== StockReservationStatus.OPEN) return ZERO;
    await this.lock(tx, reservation.shopId, reservation.productId);
    const take = Prisma.Decimal.min(quantity, reservation.quantity);
    const left = reservation.quantity.minus(take);
    await tx.stockReservation.update({
      where: { id: reservation.id },
      data: left.lte(0) ? { quantity: ZERO, status: StockReservationStatus.RELEASED, releasedAt: new Date(), releaseReason: 'FULFILLED' } : { quantity: left },
    });
    await tx.stockSummary.update({ where: { shopId_productId: { shopId: reservation.shopId, productId: reservation.productId } }, data: { reservedQty: { decrement: take } } });
    return take;
  }

  /** Releases every open reservation of an order (cancelled, closed short or expired); delivered stock is untouched. */
  async releaseOrder(tx: Tx, salesOrderId: string, reason: 'CANCELLED' | 'CLOSED' | 'EXPIRED') {
    const open = await tx.stockReservation.findMany({ where: { salesOrderId, status: StockReservationStatus.OPEN }, select: { id: true, shopId: true, productId: true, quantity: true }, orderBy: { productId: 'asc' } });
    for (const r of open) {
      await this.lock(tx, r.shopId, r.productId);
      await tx.stockReservation.update({ where: { id: r.id }, data: { quantity: ZERO, status: StockReservationStatus.RELEASED, releasedAt: new Date(), releaseReason: reason } });
      await tx.stockSummary.update({ where: { shopId_productId: { shopId: r.shopId, productId: r.productId } }, data: { reservedQty: { decrement: r.quantity } } });
    }
    return open.length;
  }
}
