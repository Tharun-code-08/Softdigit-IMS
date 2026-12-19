import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { POSTING_TIMEOUT_MS, StocktakeService } from './stocktake.service';
import { ApprovalType, Prisma, StockCountStatus } from '@prisma/client';
import type {
  ApprovalDecisionContext,
  ApprovalDecisionHandler,
  ApprovalReassignContext,
} from '../approvals/services/approval-handler.registry';
import { ApproveStocktakeDto } from './dto/stocktake.dto';

/**
 * Deciding a stocktake's INVENTORY_ADJUSTMENT request from the approvals inbox
 * moves the stocktake with it: approving posts it, rejecting sends it back to be
 * counted again. The approver may not be a person who counted.
 */
@Injectable()
export class StocktakeApprovalHandler implements ApprovalDecisionHandler {
  readonly approvalType = ApprovalType.INVENTORY_ADJUSTMENT;
  /** Approving posts stock, which takes a while for a large count. */
  readonly timeoutMs = POSTING_TIMEOUT_MS;

  /** B3.7d: absent in unit tests that build the handler by hand. */
  constructor(@Optional() private readonly stocktakes?: StocktakeService) {}

  async onApproved(tx: Prisma.TransactionClient, ctx: ApprovalDecisionContext): Promise<void> {
    const session = await this.pendingSession(tx, ctx.request.id);
    if (!session || !this.stocktakes) return;
    const dto = plainToInstance(ApproveStocktakeDto, { reasons: ctx.lineReasons });
    if (validateSync(dto).length) throw new BadRequestException('Each reason needs a line and one of the listed reasons');
    await this.stocktakes.applyApproval(tx, session.id, ctx.approverId, dto.reasons, { fromPhoneApp: ctx.fromPhoneApp });
  }

  async onRejected(tx: Prisma.TransactionClient, ctx: ApprovalDecisionContext & { reason: string }): Promise<void> {
    const session = await this.pendingSession(tx, ctx.request.id);
    if (!session || !this.stocktakes) return;
    await this.stocktakes.sendBack(tx, session.id, ctx.approverId, ctx.reason);
  }

  async assigneeProblem(tx: Prisma.TransactionClient, ctx: ApprovalReassignContext): Promise<string | null> {
    const session = await tx.stockCountSession.findFirst({
      where: { approvalId: ctx.request.id },
      select: { shopId: true, startedById: true, assignedCounterIds: true, items: { where: { countedById: ctx.assigneeId }, select: { id: true }, take: 1 } },
    });
    if (!session || !this.stocktakes) return null;
    const counters = [session.startedById, ...(Array.isArray(session.assignedCounterIds) ? (session.assignedCounterIds as string[]) : [])];
    if (counters.includes(ctx.assigneeId) || session.items.length) return 'This person counted the stock, so cannot approve it';
    return this.stocktakes.approverProblem(tx, ctx.companyId, session.shopId, ctx.assigneeId);
  }

  async onReassigned(tx: Prisma.TransactionClient, ctx: ApprovalReassignContext): Promise<void> {
    await tx.stockCountSession.updateMany({ where: { approvalId: ctx.request.id }, data: { approvalAssigneeId: ctx.assigneeId } });
  }

  private pendingSession(tx: Prisma.TransactionClient, approvalId: string) {
    return tx.stockCountSession.findFirst({
      where: { approvalId, status: StockCountStatus.PENDING_APPROVAL },
      select: { id: true },
    });
  }
}
