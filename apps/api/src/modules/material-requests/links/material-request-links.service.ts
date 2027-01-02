import { BadRequestException, Injectable } from '@nestjs/common';
import { MaterialRequestPurpose, MaterialRequestStatus, Prisma, PurchaseOrderStatus } from '@prisma/client';

type Tx = Prisma.TransactionClient;
const LABEL: Record<MaterialRequestPurpose, string> = { PURCHASE: 'buy', TRANSFER: 'move from another shop' };

/**
 * B3.3c: purchase orders, RFQs and stock transfers made from a material request. They record the request
 * (`material_request_id`); the request's ordered quantities and status are recounted from them whenever one is
 * made, changed or cancelled, so they never drift.
 */
@Injectable()
export class MaterialRequestLinksService {
  /**
   * The request a new document is made from: given directly (checked: this company's, approved, for this purpose
   * and shop), or inherited from the RFQ a purchase order is made from.
   */
  async resolve(
    tx: Tx,
    args: { companyId: string; materialRequestId?: string | null; rfqId?: string | null; purpose: MaterialRequestPurpose; shopId: string },
  ): Promise<string | null> {
    if (args.materialRequestId) {
      // Two people who order it at once come one after the other, and the second finds it ordered.
      await this.hold(tx, args.materialRequestId);
      const request = await tx.materialRequest.findFirst({ where: { id: args.materialRequestId, companyId: args.companyId }, select: { id: true, status: true, purpose: true, shopId: true, requestNumber: true } });
      if (!request) throw new BadRequestException('Material request not found');
      if (request.status !== MaterialRequestStatus.APPROVED) throw new BadRequestException(`${request.requestNumber} is not an approved request with goods still to order`);
      if (request.purpose !== args.purpose) throw new BadRequestException(`${request.requestNumber} asks to ${LABEL[request.purpose]}`);
      if (request.shopId !== args.shopId) throw new BadRequestException(`${request.requestNumber} is for another shop`);
      return request.id;
    }
    if (args.rfqId) {
      const rfq = await tx.rfqHeader.findUnique({ where: { id: args.rfqId }, select: { materialRequestId: true } });
      if (!rfq?.materialRequestId) return null;
      await this.hold(tx, rfq.materialRequestId);
      return rfq.materialRequestId;
    }
    return null;
  }

  /** Until the transaction ends. Before its lines and before the number of a new document, everywhere: whoever takes them the other way round would wait for each other for ever. */
  private async hold(tx: Tx, requestId: string): Promise<void> {
    await tx.$executeRaw`SELECT id FROM material_requests WHERE id = ${requestId}::uuid FOR UPDATE`;
  }

  /**
   * Recounts what has been ordered against each line (open purchase orders and transfers made from the request) and
   * moves an approved request to Ordered once every line is covered, or back when a cancellation uncovers one.
   */
  async refresh(tx: Tx, requestId: string): Promise<void> {
    await this.hold(tx, requestId);
    const request = await tx.materialRequest.findUnique({ where: { id: requestId }, select: { id: true, status: true, items: { select: { id: true, productId: true, quantity: true } } } });
    if (!request) return;
    const [poLines, transferLines] = await Promise.all([
      tx.purchaseOrderItem.findMany({ where: { header: { materialRequestId: requestId, status: { not: PurchaseOrderStatus.CANCELLED } } }, select: { productId: true, orderQty: true } }),
      tx.stockTransferItem.findMany({ where: { header: { materialRequestId: requestId } }, select: { productId: true, quantity: true } }),
    ]);
    const ordered = new Map<string, Prisma.Decimal>();
    for (const line of poLines) ordered.set(line.productId, (ordered.get(line.productId) ?? new Prisma.Decimal(0)).plus(line.orderQty));
    for (const line of transferLines) ordered.set(line.productId, (ordered.get(line.productId) ?? new Prisma.Decimal(0)).plus(line.quantity));
    for (const item of request.items) {
      await tx.materialRequestItem.update({ where: { id: item.id }, data: { orderedQuantity: ordered.get(item.productId) ?? new Prisma.Decimal(0) } });
    }
    const covered = request.items.every((item) => (ordered.get(item.productId) ?? new Prisma.Decimal(0)).gte(item.quantity));
    const open: MaterialRequestStatus[] = [MaterialRequestStatus.APPROVED, MaterialRequestStatus.ORDERED];
    if (open.includes(request.status)) {
      const next = covered ? MaterialRequestStatus.ORDERED : MaterialRequestStatus.APPROVED;
      if (next !== request.status) await tx.materialRequest.update({ where: { id: requestId }, data: { status: next } });
    }
  }
}
