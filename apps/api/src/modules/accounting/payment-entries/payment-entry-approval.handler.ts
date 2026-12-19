import { BadRequestException, Injectable } from '@nestjs/common';
import { assertCanApprove } from '../core/books-guards';
import { ApprovalType, Prisma } from '@prisma/client';
import type { ApprovalDecisionContext, ApprovalDecisionHandler, ApprovalReassignContext } from '../../approvals/services/approval-handler.registry';
import { PaymentEntryService } from './payment-entry.service';

/**
 * Deciding a payment entry's approval request from the inbox: approving posts
 * it and applies the allocations asked for (in the decision's transaction);
 * rejecting leaves it rejected, with nothing posted. The approver may not be
 * who made the entry.
 */
@Injectable()
export class PaymentEntryApprovalHandler implements ApprovalDecisionHandler {
  readonly approvalType = ApprovalType.PAYMENT_ENTRY;

  constructor(private readonly entries: PaymentEntryService) {}

  async onApproved(tx: Prisma.TransactionClient, ctx: ApprovalDecisionContext): Promise<void> {
    if (!ctx.request.referenceId) return;
    await this.entries.approveInTx(tx, ctx.companyId, ctx.request.referenceId, ctx.approverId, ctx.request.id);
  }

  async onRejected(tx: Prisma.TransactionClient, ctx: ApprovalDecisionContext & { reason: string }): Promise<void> {
    if (!ctx.request.referenceId) return;
    await this.entries.rejectInTx(tx, ctx.companyId, ctx.request.referenceId, ctx.approverId, ctx.request.id, ctx.reason);
  }

  async assigneeProblem(tx: Prisma.TransactionClient, ctx: ApprovalReassignContext): Promise<string | null> {
    const entry = await tx.paymentEntry.findFirst({ where: { approvalId: ctx.request.id, companyId: ctx.companyId }, select: { createdById: true } });
    try {
      await assertCanApprove(tx, ctx.companyId, ctx.assigneeId, entry?.createdById ?? '');
      return null;
    } catch (error) {
      if (error instanceof BadRequestException) return error.message;
      throw error;
    }
  }

  async onReassigned(tx: Prisma.TransactionClient, ctx: ApprovalReassignContext): Promise<void> {
    await tx.paymentEntry.updateMany({ where: { approvalId: ctx.request.id, companyId: ctx.companyId }, data: { approverId: ctx.assigneeId } });
  }
}
