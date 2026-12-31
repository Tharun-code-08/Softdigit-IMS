import { BadRequestException, ConflictException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalStatus, ApprovalType, MembershipStatus, type CrmDeal, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { type ApprovalDecisionContext, type ApprovalDecisionHandler, ApprovalHandlerRegistry } from '../../approvals/services/approval-handler.registry';
import { ApprovalService } from '../../approvals/services/approval.service';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { CrmSetupService } from '../setup/crm-setup.service';
import { addDealEvent } from './deal-events';
import { assertNeeds, moveIn, type Stage } from './deal-move';

type Tx = Prisma.TransactionClient;

/** A move that somebody else has to say yes to: asked for here, decided in Approvals. */
@Injectable()
export class DealApprovalService implements ApprovalDecisionHandler, OnModuleInit {
  readonly approvalType = ApprovalType.CRM_DEAL;

  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
    private readonly approvals: ApprovalService,
    private readonly handlers: ApprovalHandlerRegistry,
  ) {}

  onModuleInit(): void {
    this.handlers.register(this);
  }

  async ask(tx: Tx, setup: CrmSetup, deal: CrmDeal, stage: Stage, approverId: string, userId: string): Promise<void> {
    if (deal.approvalId && deal.pendingStageKey === stage.key && (await tx.approvalRequest.count({ where: { id: deal.approvalId, status: ApprovalStatus.PENDING } })) > 0) {
      throw new ConflictException({ code: 'WAITING_APPROVAL', message: 'This move is waiting for approval already' });
    }
    const approver = await tx.user.findFirst({ where: { id: approverId, isActive: true, deletedAt: null, memberships: { some: { companyId: deal.companyId, status: MembershipStatus.ACTIVE } } }, select: { name: true, email: true } });
    if (!approver) throw new BadRequestException({ code: 'NO_APPROVER', message: 'The person who approves deals has left. Ask SoftDigit to name another' });
    if (deal.approvalId) await tx.approvalRequest.updateMany({ where: { id: deal.approvalId, status: ApprovalStatus.PENDING }, data: { status: ApprovalStatus.REJECTED, rejectedAt: new Date(), rejectionReason: 'Another stage was asked for' } });
    const request = await tx.approvalRequest.create({
      data: { companyId: deal.companyId, requestedBy: userId, assignedTo: approverId, approvalType: ApprovalType.CRM_DEAL, referenceId: deal.id, documentNumber: deal.title.slice(0, 60), amount: deal.value, description: `Move the deal "${deal.title}" to ${stage.name}`, status: ApprovalStatus.PENDING },
    });
    await this.approvals.notifyRequested(tx, request);
    const waiting = await tx.crmDeal.update({ where: { id: deal.id }, data: { approvalId: request.id, pendingStageKey: stage.key } });
    await addDealEvent(tx, setup, waiting, 'APPROVAL', userId, { data: { state: 'asked', to: stage.name, approver: approver.name ?? approver.email } });
  }

  /** What a deal is waiting for, for its page. */
  async waiting(user: RequestUser, deal: CrmDeal) {
    if (!deal.approvalId) return null;
    const request = await this.prisma.approvalRequest.findFirst({ where: { id: deal.approvalId, status: ApprovalStatus.PENDING }, select: { assignedTo: true, approver: { select: { name: true, email: true } } } });
    return request ? { stageKey: deal.pendingStageKey!, approver: request.approver.name ?? request.approver.email, mine: request.assignedTo === user.id } : null;
  }

  async onApproved(tx: Tx, ctx: ApprovalDecisionContext): Promise<void> {
    const deal = await this.waitingOn(tx, ctx.request.id);
    // Moved since it was asked: there is nothing left to approve.
    if (!deal) return;
    const { document: setup } = await this.setups.live(ctx.companyId, tx);
    const stage = setup.pipelines.find((one) => one.key === deal.pipelineKey)?.stages.find((one) => one.key === deal.pendingStageKey && one.active);
    if (!stage) throw new BadRequestException('This stage does not exist any more. Reject the request');
    await assertNeeds(tx, deal, stage);
    await moveIn(tx, setup, deal, stage, ctx.approverId, { data: { approved: true } });
  }

  async onRejected(tx: Tx, ctx: ApprovalDecisionContext & { reason: string }): Promise<void> {
    const deal = await this.waitingOn(tx, ctx.request.id);
    if (!deal) return;
    const { document: setup } = await this.setups.live(ctx.companyId, tx);
    const back = await tx.crmDeal.update({ where: { id: deal.id }, data: { approvalId: null, pendingStageKey: null } });
    await addDealEvent(tx, setup, back, 'APPROVAL', ctx.approverId, { data: { state: 'refused', reason: ctx.reason } });
  }

  private async waitingOn(tx: Tx, approvalId: string): Promise<CrmDeal | null> {
    await tx.$queryRaw`SELECT 1 FROM crm_deals WHERE approval_id = ${approvalId}::uuid FOR UPDATE`;
    return tx.crmDeal.findUnique({ where: { approvalId } });
  }
}
