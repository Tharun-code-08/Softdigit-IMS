import { BadRequestException, Injectable } from '@nestjs/common';
import { ApprovalType, MaterialRequestStatus, Prisma } from '@prisma/client';
import type { ApprovalDecisionContext, ApprovalDecisionHandler } from '../approvals/services/approval-handler.registry';

/**
 * B3.3a: deciding a material request's approval in the approvals inbox moves the request with it. The person who
 * asked for the goods may not approve them.
 */
@Injectable()
export class MaterialRequestApprovalHandler implements ApprovalDecisionHandler {
  readonly approvalType = ApprovalType.MATERIAL_REQUEST;

  async onApproved(tx: Prisma.TransactionClient, ctx: ApprovalDecisionContext): Promise<void> {
    const request = await this.pending(tx, ctx.request.id);
    if (!request) return;
    if (request.requestedById === ctx.approverId) throw new BadRequestException('Self-approval is not allowed');
    await tx.materialRequest.update({ where: { id: request.id }, data: { status: MaterialRequestStatus.APPROVED, decidedById: ctx.approverId, decidedAt: new Date() } });
  }

  async onRejected(tx: Prisma.TransactionClient, ctx: ApprovalDecisionContext & { reason: string }): Promise<void> {
    const request = await this.pending(tx, ctx.request.id);
    if (!request) return;
    await tx.materialRequest.update({ where: { id: request.id }, data: { status: MaterialRequestStatus.REJECTED, decidedById: ctx.approverId, decidedAt: new Date(), rejectionReason: ctx.reason } });
  }

  private pending(tx: Prisma.TransactionClient, approvalId: string) {
    return tx.materialRequest.findFirst({ where: { approvalId, status: MaterialRequestStatus.PENDING_APPROVAL }, select: { id: true, requestedById: true } });
  }
}
