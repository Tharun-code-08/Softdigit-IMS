import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, CommentedRecordType, CrmAiState, CrmDealRole, CrmStageKind, CrmStatusKind, Prisma, type CrmDeal, type CrmLead } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { SalesQuotationsService } from '../../sales-quotations/sales-quotations.service';
import { managesShop, visibleDeals } from '../access/crm-access';
import { AutomationRunner } from '../automations/automation-runner.service';
import { openRunsOf, putDealIn } from '../bin/bin-store';
import { addDealEvent } from '../deals/deal-events';
import { addEvent, judgeAgain, qualifyIfReady, refreshFollowUp } from '../leads/lead-store';
import { LeadsService, MOST_LABELS } from '../leads/leads.service';
import type { MergeTwoDto } from './merge.dto';

type Tx = Prisma.TransactionClient;

const MERGED = 'It was merged into another one';
const twoPeople = (message: string) => new ConflictException({ code: 'TWO_PEOPLE', message });
/** What the one that stays lacks and the other has. */
const missing = <Row extends object, Key extends keyof Row>(keep: Row, other: Row, keys: readonly Key[]): Partial<Pick<Row, Key>> =>
  Object.fromEntries(keys.filter((key) => (keep[key] === null || keep[key] === '') && other[key] !== null && other[key] !== '').map((key) => [key, other[key]])) as Partial<Pick<Row, Key>>;
const filled = (answers: unknown) => Object.fromEntries(Object.entries((answers ?? {}) as Record<string, unknown>).filter(([, value]) => value !== null && value !== undefined));

/**
 * Two leads or two deals turn out to be one. What people did on the other goes to the one that stays, and empty places
 * are filled from it; nothing that stands there is overwritten. The other waits in the Bin, without what moved.
 */
@Injectable()
export class MergeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly service: LeadsService,
    private readonly runner: AutomationRunner,
    private readonly quotations: SalesQuotationsService,
    private readonly audit: AuditService,
  ) {}

  async leads(user: RequestUser, { keepId, otherId }: MergeTwoDto) {
    if (keepId === otherId) throw new BadRequestException('Choose two different leads');
    const { scope, setup } = await this.service.open(user);
    await this.prisma.$transaction(async (tx) => {
      // The runs first, as the automations do it: the other order could make the two wait for each other.
      const runs = await openRunsOf(tx, { leadId: otherId });
      const found = new Map<string, CrmLead>();
      for (const id of [keepId, otherId].sort()) found.set(id, await this.service.lockVisible(tx, scope, id));
      const [keep, other] = [found.get(keepId)!, found.get(otherId)!];
      if (keep.shopId !== other.shopId || !managesShop(scope, keep.shopId)) throw new ForbiddenException('Only a manager of this shop merges its leads');
      if (keep.personId !== other.personId) throw twoPeople('These leads are of two people. If they are the same, merge the people first');
      if (other.statusKind === CrmStatusKind.CONVERTED) throw new BadRequestException('This lead became a customer. Keep that one');

      await this.moveLead(tx, keep, other);
      await tx.crmLead.update({
        where: { id: keepId },
        data: {
          ...missing(keep, other, ['need', 'productGroup', 'quantity', 'budget', 'neededBy', 'campaign']),
          ...(keep.ownerId === null ? { ownerId: other.ownerId, teamId: other.teamId } : {}),
          answers: { ...filled(other.answers), ...filled(keep.answers) } as Prisma.InputJsonObject,
          labels: [...new Set([...keep.labels, ...other.labels])].slice(0, MOST_LABELS),
          // The later of the two says when they last asked, the earlier when they were first spoken to.
          ...(other.enquiryAt > keep.enquiryAt ? { enquiryAt: other.enquiryAt, latestSourceKey: other.latestSourceKey } : {}),
          ...(other.firstContactAt && (!keep.firstContactAt || other.firstContactAt < keep.firstContactAt) ? { firstContactAt: other.firstContactAt } : {}),
          ...(keep.previousLeadId === otherId ? { previousLeadId: other.previousLeadId } : {}),
        },
      });
      await refreshFollowUp(tx, keepId);
      await addEvent(tx, keep, 'LEADS_MERGED', user.id, { data: { need: other.need, kept: true } });

      await addEvent(tx, other, 'LEADS_MERGED', user.id, { data: { need: keep.need, kept: false } });
      await tx.crmLead.update({ where: { id: otherId }, data: { deletedAt: new Date(), deletedById: user.id, aiDueAt: null, nextFollowUpAt: null } });
      await addEvent(tx, other, 'DELETED', user.id, { rule: MERGED });
      for (const run of runs) await this.runner.stop(tx, run, MERGED);

      await judgeAgain(tx, setup, keepId);
      await qualifyIfReady(tx, setup, await tx.crmLead.findUniqueOrThrow({ where: { id: keepId } }), user.id);
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_lead', entityId: keepId, metadata: { mergedLeadId: otherId }, reason: 'Two leads merged' });
    return { id: keepId };
  }

  private async moveLead(tx: Tx, keep: CrmLead, other: CrmLead): Promise<void> {
    const [from, to] = [{ leadId: other.id }, { leadId: keep.id }];
    // One person can have a card for each colleague who works with them: what moves stands on the card of the lead that stays.
    const card = { contactId: keep.contactId };
    if (keep.contactId !== other.contactId) {
      const theirs = { contactId: other.contactId, deal: from };
      await tx.crmDealContact.deleteMany({ where: { ...theirs, deal: { ...from, contacts: { some: card } } } });
      await tx.crmDealContact.updateMany({ where: theirs, data: card });
    }
    await tx.crmActivity.updateMany({ where: from, data: to });
    await tx.crmTask.updateMany({ where: from, data: to });
    await tx.crmDeal.updateMany({ where: from, data: { ...to, ...card } });
    await tx.crmMeeting.updateMany({ where: from, data: to });
    await tx.crmVisit.updateMany({ where: from, data: to });
    await tx.crmSubmission.updateMany({ where: from, data: to });
    // An answer to a campaign goes to the lead it was sent to.
    await tx.crmCampaignRecipient.updateMany({ where: from, data: to });
    // Two chats of one person: the AI asks in one of them only.
    if ((await tx.crmPeriod.count({ where: { ...to, aiState: CrmAiState.ON } })) > 0) await tx.crmPeriod.updateMany({ where: { ...from, aiState: CrmAiState.ON }, data: { aiState: CrmAiState.OFF, aiDueAt: null } });
    await tx.crmPeriod.updateMany({ where: from, data: { ...to, ...card } });
    // A lead is recommended by one person: who is named on the one that stays remains.
    if ((await tx.crmReferral.count({ where: to })) === 0) await tx.crmReferral.updateMany({ where: from, data: to });
    await tx.crmLead.updateMany({ where: { previousLeadId: other.id, id: { not: keep.id } }, data: { previousLeadId: keep.id } });
    await this.moveComments(tx, CommentedRecordType.LEAD, keep, other);
    await this.quotations.moveCrm(tx, { leadId: other.id }, { leadId: keep.id });
  }

  async deals(user: RequestUser, { keepId, otherId }: MergeTwoDto) {
    if (keepId === otherId) throw new BadRequestException('Choose two different deals');
    const { scope, setup } = await this.service.open(user);
    await this.prisma.$transaction(async (tx) => {
      const runs = await openRunsOf(tx, { dealId: otherId });
      for (const id of [keepId, otherId].sort()) await tx.$queryRaw`SELECT 1 FROM crm_deals WHERE id = ${id}::uuid FOR UPDATE`;
      const find = (id: string) => tx.crmDeal.findFirst({ where: { AND: [visibleDeals(scope), { id }] }, include: { contact: { select: { organisationId: true } } } });
      const [keep, other] = [await find(keepId), await find(otherId)];
      if (!keep || !other) throw new NotFoundException('Deal not found');
      if (keep.shopId !== other.shopId || !managesShop(scope, keep.shopId)) throw new ForbiddenException('Only a manager of this shop merges its deals');
      const sameCustomer = keep.contactId === other.contactId || (keep.contact.organisationId !== null && keep.contact.organisationId === other.contact.organisationId);
      if (!sameCustomer) throw twoPeople('These deals are of two customers. If they are the same, merge the people first');
      if ([keep, other].some((one) => one.stageKind !== CrmStageKind.OPEN)) throw new BadRequestException('Only open deals are merged. One that is won or lost stays as it is');

      await this.moveDeal(tx, keep, other);
      const kept = await tx.crmDeal.update({ where: { id: keepId }, data: missing(keep, other, ['value', 'expectedOn', 'ownerId', 'leadId']) });
      await addDealEvent(tx, setup, kept, 'DEALS_MERGED', user.id, { data: { from: other.title } });
      await putDealIn(tx, setup, other, new Date(), user.id);
      for (const run of runs) await this.runner.stop(tx, run, MERGED);
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_deal', entityId: keepId, metadata: { mergedDealId: otherId }, reason: 'Two deals merged' });
    return { id: keepId };
  }

  private async moveDeal(tx: Tx, keep: CrmDeal, other: CrmDeal): Promise<void> {
    const [from, to] = [{ dealId: other.id }, { dealId: keep.id }];
    await tx.crmTask.updateMany({ where: from, data: to });
    await tx.crmMeeting.updateMany({ where: from, data: to });
    // Each person once, with the role they have on the one that stays.
    await tx.crmDealContact.deleteMany({ where: { ...from, contactId: { in: (await tx.crmDealContact.findMany({ where: to, select: { contactId: true } })).map((one) => one.contactId) } } });
    await tx.crmDealContact.updateMany({ where: from, data: to });
    if (keep.contactId !== other.contactId) await tx.crmDealContact.createMany({ data: [{ companyId: keep.companyId, ...to, contactId: other.contactId, role: CrmDealRole.OTHER }], skipDuplicates: true });
    // Two lists of products are not added up: that could count the same sale twice.
    if ((await tx.crmDealItem.count({ where: to })) === 0) await tx.crmDealItem.updateMany({ where: from, data: to });
    await this.moveComments(tx, CommentedRecordType.DEAL, keep, other);
    await this.quotations.moveCrm(tx, { dealId: other.id }, { dealId: keep.id });
  }

  private async moveComments(tx: Tx, recordType: CommentedRecordType, keep: { id: string; companyId: string }, other: { id: string }): Promise<void> {
    await tx.recordComment.updateMany({ where: { companyId: keep.companyId, recordType, recordId: other.id }, data: { recordId: keep.id } });
  }
}
