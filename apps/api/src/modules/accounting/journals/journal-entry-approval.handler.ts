import { BadRequestException, Injectable } from '@nestjs/common';
import { assertCanApprove } from '../core/books-guards';
import { ApprovalType, Prisma } from '@prisma/client';
import type { ApprovalDecisionContext, ApprovalDecisionHandler, ApprovalReassignContext } from '../../approvals/services/approval-handler.registry';
import { JournalEntryService } from './journal-entry.service';

/**
 * Deciding a journal entry's approval request from the inbox: approving posts
 * it to the ledger (in the decision's transaction), rejecting sends it back to
 * draft with the reason. The approver may not be who made the entry.
 */
@Injectable()
export class JournalEntryApprovalHandler implements ApprovalDecisionHandler {
  readonly approvalType = ApprovalType.JOURNAL_ENTRY;

  constructor(private readonly journals: JournalEntryService) {}

  async onApproved(tx: Prisma.TransactionClient, ctx: ApprovalDecisionContext): Promise<void> {
    if (!ctx.request.referenceId) return;
    await this.journals.approveInTx(tx, ctx.companyId, ctx.request.referenceId, ctx.approverId, ctx.request.id);
  }

  async onRejected(tx: Prisma.TransactionClient, ctx: ApprovalDecisionContext & { reason: string }): Promise<void> {
    if (!ctx.request.referenceId) return;
    await this.journals.rejectInTx(tx, ctx.companyId, ctx.request.referenceId, ctx.approverId, ctx.request.id, ctx.reason);
  }

  async assigneeProblem(tx: Prisma.TransactionClient, ctx: ApprovalReassignContext): Promise<string | null> {
    const entry = await tx.journalEntry.findFirst({ where: { approvalId: ctx.request.id, companyId: ctx.companyId }, select: { createdById: true } });
    try {
      await assertCanApprove(tx, ctx.companyId, ctx.assigneeId, entry?.createdById ?? '');
      return null;
    } catch (error) {
      if (error instanceof BadRequestException) return error.message;
      throw error;
    }
  }

  async onReassigned(tx: Prisma.TransactionClient, ctx: ApprovalReassignContext): Promise<void> {
    await tx.journalEntry.updateMany({ where: { approvalId: ctx.request.id, companyId: ctx.companyId }, data: { approverId: ctx.assigneeId } });
  }
}
