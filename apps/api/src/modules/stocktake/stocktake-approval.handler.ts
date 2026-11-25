import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { StocktakeService } from './stocktake.service';
import { ApprovalType, Prisma, StockCountStatus } from '@prisma/client';
import type {
  ApprovalDecisionContext,
  ApprovalDecisionHandler,
} from '../approvals/services/approval-handler.registry';

/**
 * Deciding a stocktake's INVENTORY_ADJUSTMENT request from the approvals inbox
 * moves the stocktake with it. The approver may not be the person who counted.
 */
@Injectable()
export class StocktakeApprovalHandler implements ApprovalDecisionHandler {
  readonly approvalType = ApprovalType.INVENTORY_ADJUSTMENT;

  /** B3.7d: absent in unit tests that build the handler by hand. */
  constructor(@Optional() private readonly stocktakes?: StocktakeService) {}

  async onApproved(tx: Prisma.TransactionClient, ctx: ApprovalDecisionContext): Promise<void> {
    const session = await this.pendingSession(tx, ctx.request.id);
    if (!session) return;
    if (session.startedById === ctx.approverId) {
      throw new BadRequestException('Self-approval is not allowed');
    }
    // B3.7d: a count whose serials no longer check out is not approved (the approver rejects it for correction).
    if (this.stocktakes) {
      const full = await tx.stockCountSession.findUniqueOrThrow({ where: { id: session.id }, select: { shopId: true, sessionNumber: true, items: { select: { productId: true, countedQty: true, expectedQty: true, serialNumbers: true } } } });
      await this.stocktakes.checkSerials(tx, full);
    }
    await tx.stockCountSession.update({
      where: { id: session.id },
      data: { status: StockCountStatus.APPROVED, approvedById: ctx.approverId, approvedAt: new Date() },
    });
  }

  async onRejected(tx: Prisma.TransactionClient, ctx: ApprovalDecisionContext & { reason: string }): Promise<void> {
    const session = await this.pendingSession(tx, ctx.request.id);
    if (!session) return;
    await tx.stockCountSession.update({
      where: { id: session.id },
      data: {
        status: StockCountStatus.REJECTED,
        rejectedById: ctx.approverId,
        rejectedAt: new Date(),
        rejectionReason: ctx.reason,
      },
    });
  }

  private pendingSession(tx: Prisma.TransactionClient, approvalId: string) {
    return tx.stockCountSession.findFirst({
      where: { approvalId, status: StockCountStatus.PENDING_APPROVAL },
      select: { id: true, startedById: true },
    });
  }
}
