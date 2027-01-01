import { BadRequestException, ConflictException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalStatus, ApprovalType, CrmStageKind, MembershipStatus, type CrmDeal, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { type ApprovalDecisionContext, type ApprovalDecisionHandler, ApprovalHandlerRegistry, type ApprovalReassignContext } from '../../approvals/services/approval-handler.registry';
import { ApprovalService } from '../../approvals/services/approval.service';
import { holders } from '../leads/lead-assignment';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { CrmSetupService } from '../setup/crm-setup.service';
import { addDealEvent } from './deal-events';
import { NOT_WAITING, assertNeeds, dropRequest, moveIn, needsError, type Stage } from './deal-move';
import { askedBy, fits, madeWorse, measure, newlyFit, rulesBefore, type DealRule, type Measures } from './deal-rules';

type Tx = Prisma.TransactionClient;
/** Who has to say yes, in this order, and whether a rule of the shop asks for it. */
export type Asked = { people: string[]; byRule: boolean; /** What the approver should know besides the worth. */ note: string };

const CHANGED = 'The deal was changed after this was asked. Ask again';

/**
 * A move that somebody else has to say yes to: asked for here, decided in Approvals. A stage asks for the one approver of
 * the company; a rule asks for one or two people by what the deal is worth or how far it is below the normal prices
 * (`deal-rules.ts`). They are asked one after the other, each with a request of their own.
 */
@Injectable()
export class DealApprovalService implements ApprovalDecisionHandler, OnModuleInit {
  readonly approvalType = ApprovalType.CRM_DEAL;
  /** Whom a request may be given to, worked out once for a list of people. */
  private readonly able = new WeakMap<object, Promise<(userId: string) => string | null>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
    private readonly approvals: ApprovalService,
    private readonly handlers: ApprovalHandlerRegistry,
  ) {}

  onModuleInit(): void {
    this.handlers.register(this);
  }

  /** Whom this person has to ask before the deal goes into the stage. Nobody: they may move it. */
  async needed(tx: Tx, setup: CrmSetup, deal: CrmDeal, stage: Stage, user: RequestUser): Promise<Asked> {
    const rules = rulesBefore(setup, deal.pipelineKey, stage);
    // A rule about the worth cannot pass what nobody has said.
    if (deal.value === null && rules.some((rule) => rule.by === 'amount')) throw needsError(stage, ['value']);
    const measures = rules.length > 0 ? await measure(tx, deal) : null;
    const held = measures ? rules.filter((rule) => fits(rule, measures)) : [];
    const people = withoutThem(askedBy(held), user);
    // The approver of the stage, as before there were rules.
    if (stage.needs.approval && setup.dealApproverId && setup.dealApproverId !== user.id && !people.includes(setup.dealApproverId)) return { people: [...people, setup.dealApproverId], byRule: people.length > 0, note: noteOf(held, measures) };
    return { people, byRule: people.length > 0, note: noteOf(held, measures) };
  }

  async ask(tx: Tx, setup: CrmSetup, deal: CrmDeal, stage: Stage, { people, byRule, note }: Asked, userId: string): Promise<void> {
    if (deal.approvalId && deal.pendingStageKey === stage.key && (await tx.approvalRequest.count({ where: { id: deal.approvalId, status: ApprovalStatus.PENDING } })) > 0) {
      throw new ConflictException({ code: 'WAITING_APPROVAL', message: 'This move is waiting for approval already' });
    }
    await dropRequest(tx, deal, 'Another stage was asked for');
    const names = await this.names(tx, deal.companyId, people);
    const waiting = await this.request(tx, deal, stage, people, { byRule, note, requestedBy: userId });
    await addDealEvent(tx, setup, waiting, 'APPROVAL', userId, { data: { state: 'asked', to: stage.name, approver: names[0]!, ...(names.length > 1 ? { then: names.slice(1).join(', ') } : {}) } });
  }

  /** Asks the first of `people`; the others wait for their turn on the deal. */
  private async request(tx: Tx, deal: CrmDeal, stage: Stage, people: string[], { byRule, note, requestedBy }: { byRule: boolean; note: string; requestedBy: string }): Promise<CrmDeal> {
    const request = await tx.approvalRequest.create({
      data: { companyId: deal.companyId, requestedBy, assignedTo: people[0]!, approvalType: ApprovalType.CRM_DEAL, referenceId: deal.id, documentNumber: deal.title.slice(0, 60), amount: deal.value, description: `Move the deal "${deal.title}" to ${stage.name}${note ? `. ${note}` : ''}`, status: ApprovalStatus.PENDING },
    });
    await this.approvals.notifyRequested(tx, request);
    return tx.crmDeal.update({ where: { id: deal.id }, data: { approvalId: request.id, pendingStageKey: stage.key, approvalsLeft: people.slice(1), approvalByRule: byRule } });
  }

  /** The names of those who are asked. Somebody who has left cannot say yes, and it is told before anybody is asked. */
  private async names(tx: Tx, companyId: string, people: string[]): Promise<string[]> {
    const found = await tx.user.findMany({ where: { id: { in: people }, isActive: true, deletedAt: null, memberships: { some: { companyId, status: MembershipStatus.ACTIVE } } }, select: { id: true, name: true, email: true } });
    const names = people.map((id) => found.find((one) => one.id === id)).map((one) => one && (one.name ?? one.email));
    if (names.some((one) => !one)) throw new BadRequestException({ code: 'NO_APPROVER', message: 'The person who approves deals has left. Name another in the CRM settings, or ask SoftDigit' });
    return names as string[];
  }

  /**
   * After the worth or the products changed. What waits for a yes was asked for another deal than this one now, so the
   * question is taken back. And a deal that stands behind a rule already may not be changed past it, only by whoever the
   * rule names. `user` is null for news of a quotation: that is a fact, and only the question is taken back.
   */
  async changed(tx: Tx, setup: CrmSetup, was: Measures, deal: CrmDeal, user: RequestUser | null): Promise<void> {
    if (setup.dealRules.length === 0) return;
    const now = await measure(tx, deal);
    const stages = setup.pipelines.find((one) => one.key === deal.pipelineKey)?.stages ?? [];
    const waitsFor = deal.approvalId ? stages.find((one) => one.key === deal.pendingStageKey) : undefined;
    if (waitsFor && madeWorse(rulesBefore(setup, deal.pipelineKey, waitsFor), was, now).length > 0) {
      await dropRequest(tx, deal, CHANGED);
      const back = await tx.crmDeal.update({ where: { id: deal.id }, data: NOT_WAITING });
      await addDealEvent(tx, setup, back, 'APPROVAL', null, { data: { state: 'dropped', reason: CHANGED } });
    }
    const here = stages.find((one) => one.key === deal.stageKey);
    if (!user || !here) return;
    const rules = rulesBefore(setup, deal.pipelineKey, here);
    // A sale that is won is not made larger afterwards; in an open stage a deal grows, and is asked about when it goes on.
    const people = withoutThem(askedBy(deal.stageKind === CrmStageKind.WON ? madeWorse(rules, was, now) : newlyFit(rules, was, now)), user);
    if (people.length > 0) throw new ConflictException({ code: 'NEEDS_APPROVAL', message: `This deal is in "${here.name}" already. With this change it needs an approval: move it back to an earlier stage first, change it there, and ask again` });
  }

  /** What a deal is waiting for, for its page. */
  async waiting(user: RequestUser, deal: CrmDeal) {
    if (!deal.approvalId) return null;
    const request = await this.prisma.approvalRequest.findFirst({ where: { id: deal.approvalId, status: ApprovalStatus.PENDING }, select: { assignedTo: true, approver: { select: { name: true, email: true } } } });
    if (!request) return null;
    const later = deal.approvalsLeft.length > 0 ? await this.prisma.user.findMany({ where: { id: { in: deal.approvalsLeft } }, select: { id: true, name: true, email: true } }) : [];
    return { stageKey: deal.pendingStageKey!, approver: request.approver.name ?? request.approver.email, mine: request.assignedTo === user.id, then: deal.approvalsLeft.flatMap((id) => later.find((one) => one.id === id) ?? []).map((one) => one.name ?? one.email) };
  }

  async onApproved(tx: Tx, ctx: ApprovalDecisionContext): Promise<void> {
    const deal = await this.waitingOn(tx, ctx.request.id);
    // Moved since it was asked: there is nothing left to approve.
    if (!deal) return;
    const { document: setup } = await this.setups.live(ctx.companyId, tx);
    const stage = setup.pipelines.find((one) => one.key === deal.pipelineKey)?.stages.find((one) => one.key === deal.pendingStageKey && one.active);
    if (!stage) throw new BadRequestException('This stage does not exist any more. Reject the request');
    await assertNeeds(tx, deal, stage);
    if (deal.approvalsLeft.length > 0) {
      const [next] = await this.names(tx, deal.companyId, deal.approvalsLeft);
      // Still in the name of whoever asked first.
      const waiting = await this.request(tx, deal, stage, deal.approvalsLeft, { byRule: deal.approvalByRule, note: 'Approved once already', requestedBy: ctx.request.requestedBy ?? ctx.approverId });
      await addDealEvent(tx, setup, waiting, 'APPROVAL', ctx.approverId, { data: { state: 'agreed', to: stage.name, approver: next! } });
      return;
    }
    await moveIn(tx, setup, deal, stage, ctx.approverId, { data: { approved: true } });
  }

  async onRejected(tx: Tx, ctx: ApprovalDecisionContext & { reason: string }): Promise<void> {
    const deal = await this.waitingOn(tx, ctx.request.id);
    if (!deal) return;
    const { document: setup } = await this.setups.live(ctx.companyId, tx);
    const back = await tx.crmDeal.update({ where: { id: deal.id }, data: NOT_WAITING });
    await addDealEvent(tx, setup, back, 'APPROVAL', ctx.approverId, { data: { state: 'refused', reason: ctx.reason } });
  }

  /**
   * Whoever asks may pass a request on, which must not be a way round a rule: it goes only to somebody whom the rules name
   * for a deal like this one, or who may change the rules, and to nobody twice. The approver of a stage is passed on as before.
   */
  async assigneeProblem(tx: Tx, { request, companyId, assigneeId }: ApprovalReassignContext): Promise<string | null> {
    const found = this.able.get(tx) ?? this.mayBeAsked(tx, request.id, companyId);
    this.able.set(tx, found);
    return (await found)(assigneeId);
  }

  private async mayBeAsked(tx: Tx, requestId: string, companyId: string): Promise<(userId: string) => string | null> {
    const deal = await tx.crmDeal.findFirst({ where: { approvalId: requestId, companyId, deletedAt: null } });
    if (!deal?.approvalByRule) return () => null;
    const { document: setup } = await this.setups.live(companyId, tx);
    const stage = setup.pipelines.find((one) => one.key === deal.pipelineKey)?.stages.find((one) => one.key === deal.pendingStageKey);
    const measures = await measure(tx, deal);
    const named = stage ? askedBy(rulesBefore(setup, deal.pipelineKey, stage).filter((rule) => fits(rule, measures))) : [];
    const may = new Set([...named, ...(await holders(tx, companyId, null, 'crm_config:write')).map((one) => one.id)]);
    const asked = await tx.crmDealEvent.findFirst({ where: { dealId: deal.id, type: 'APPROVAL', data: { path: ['state'], equals: 'asked' } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { createdAt: true } });
    const said = new Set((await tx.approvalRequest.findMany({ where: { companyId, approvalType: ApprovalType.CRM_DEAL, referenceId: deal.id, status: ApprovalStatus.APPROVED, approvedAt: { gte: asked?.createdAt ?? deal.createdAt } }, select: { assignedTo: true } })).map((one) => one.assignedTo));
    return (userId) => (said.has(userId) ? 'This person has approved it already' : deal.approvalsLeft.includes(userId) ? 'This person is asked next anyway' : may.has(userId) ? null : 'Only somebody your approval rules name for such a deal, or who may change the rules, can approve it');
  }

  private async waitingOn(tx: Tx, approvalId: string): Promise<CrmDeal | null> {
    await tx.$queryRaw`SELECT 1 FROM crm_deals WHERE approval_id = ${approvalId}::uuid FOR UPDATE`;
    return tx.crmDeal.findUnique({ where: { approvalId } });
  }
}

/** Moving it is saying yes, for a person. A key is not: it may be the approver's and be used by a program. */
const withoutThem = (people: string[], user: RequestUser): string[] => (user.apiKeyId || user.supportSessionId ? people : people.filter((id) => id !== user.id));

const noteOf = (rules: DealRule[], measures: Measures | null): string => (measures?.discount && rules.some((rule) => rule.by === 'discount') ? `${measures.discount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}% below the normal price` : '');
