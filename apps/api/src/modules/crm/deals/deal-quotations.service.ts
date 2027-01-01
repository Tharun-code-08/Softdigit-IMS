import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmStageKind, SalesQuotationStatus, type CrmDeal, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { companyToday } from '../../../common/utils/tenant-today';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { SalesQuotationsService } from '../../sales-quotations/sales-quotations.service';
import { visibleDeals } from '../access/crm-access';
import { LeadsService } from '../leads/leads.service';
import { addEvent } from '../leads/lead-store';
import { assertFeature } from '../setup/crm-features';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { CrmSetupService } from '../setup/crm-setup.service';
import type { QuoteDealDto } from './deals.dto';
import { takeOut } from '../bin/bin-store';
import { addDealEvent } from './deal-events';
import { DealApprovalService } from './deal-approval.service';
import { moveIn, skipped } from './deal-move';
import { measure } from './deal-rules';

type Tx = Prisma.TransactionClient;
/** News of a quotation as it arrives from the event platform. */
export type QuotationNews = { companyId: string; eventId: string; dealId: string | null; leadId?: string | null; quotationId: string; number: string; status: string; total: string; /** A draft that was deleted: there is no quotation left to read. */ deleted?: boolean };

const DAY = 86_400_000;
/** States in which the quotation's total is what the deal is worth. */
const COUNTS: string[] = [SalesQuotationStatus.SENT, SalesQuotationStatus.ACCEPTED, SalesQuotationStatus.CONVERTED];

/** The quotations made for a deal, newest first, with the order each became. */
export async function quotationsOfDeal(prisma: PrismaService, deal: CrmDeal) {
  const rows = await prisma.salesQuotationHeader.findMany({
    where: { crmDealId: deal.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, quoteNumber: true, status: true, totalValue: true, validUntil: true, refusedAt: true, salesOrder: { select: { id: true, soNumber: true, status: true } } },
  });
  const today = rows.length > 0 ? await companyToday(prisma, deal.companyId) : new Date();
  return rows.map((one) => ({
    id: one.id, number: one.quoteNumber, status: one.status, total: one.totalValue?.toString() ?? null,
    validUntil: one.validUntil?.toISOString().slice(0, 10) ?? null,
    refused: one.refusedAt !== null,
    expired: one.status === SalesQuotationStatus.SENT && one.validUntil !== null && one.validUntil < today,
    order: one.salesOrder ? { id: one.salesOrder.id, number: one.salesOrder.soNumber, status: one.salesOrder.status } : null,
  }));
}

/** Deals and their quotations: made from the deal, and followed until they are orders. */
@Injectable()
export class DealQuotationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly setups: CrmSetupService,
    private readonly quotations: SalesQuotationsService,
    private readonly approvals: DealApprovalService,
  ) {}

  /** A quotation of the deal's products at the deal's prices, for the customer the person became. Nothing is typed again. */
  async make(user: RequestUser, dealId: string, dto: QuoteDealDto) {
    const { scope, setup } = await this.leads.open(user);
    assertFeature(setup, 'quotations');
    const deal = await this.prisma.crmDeal.findFirst({ where: { AND: [visibleDeals(scope), { id: dealId }] }, include: { items: { orderBy: { position: 'asc' } }, contact: { select: { customerId: true } }, lead: { select: { customerId: true } } } });
    if (!deal) throw new NotFoundException('Deal not found');
    const customerId = deal.lead?.customerId ?? deal.contact.customerId;
    if (!customerId) throw new BadRequestException({ code: 'NOT_A_CUSTOMER', message: 'Make the lead a customer first. A quotation needs one.' });
    if (deal.items.length === 0 || deal.items.some((one) => !one.productId || one.price === null)) throw new BadRequestException({ code: 'DEAL_PRODUCTS', message: 'Add the products of this deal, each with a price' });
    const quotation = await this.quotations.create(
      user,
      { customerId, shopId: deal.shopId, validUntil: dto.validUntil, remarks: dto.remarks, items: deal.items.map((one) => ({ productId: one.productId!, quantity: Number(one.quantity), unitPrice: Number(one.price) })) },
      await this.linkFor(setup, deal),
    );
    await this.made(setup, deal.id, quotation, user.id);
    return { id: quotation.id, number: quotation.quoteNumber, total: quotation.totalValue?.toString() ?? null };
  }

  /** Sends a draft of this deal. By the deal's own access: whoever works it need not see the lead. */
  async send(user: RequestUser, dealId: string, quotationId: string) {
    const { scope, setup } = await this.leads.open(user);
    assertFeature(setup, 'quotations');
    const deal = await this.prisma.crmDeal.findFirst({ where: { AND: [visibleDeals(scope), { id: dealId }] }, select: { id: true } });
    if (!deal || (await this.prisma.salesQuotationHeader.count({ where: { id: quotationId, crmDealId: deal.id } })) === 0) throw new NotFoundException('Quotation not found');
    const sent = await this.quotations.send(user, quotationId);
    return { id: sent.id, status: sent.status, emailDelivery: sent.emailDelivery ?? null, whatsappDelivery: 'whatsappDelivery' in sent ? sent.whatsappDelivery : null };
  }

  /** The deal and who is credited, as the quotation keeps them. */
  async linkFor(setup: CrmSetup, deal: CrmDeal) {
    const salesPerson = setup.conversion.keepSalesPerson && deal.ownerId ? await this.prisma.salesPerson.findFirst({ where: { companyId: deal.companyId, userId: deal.ownerId, isActive: true, isGroup: false }, select: { id: true } }) : null;
    return { crmDealId: deal.id, salesPersonId: salesPerson?.id ?? null };
  }

  /** The only open deal of a lead, for a quotation made from the lead's own page. */
  async onlyOpenDeal(setup: CrmSetup, leadId: string): Promise<CrmDeal | null> {
    if (!setup.features.deals) return null;
    const open = await this.prisma.crmDeal.findMany({ where: { leadId, deletedAt: null, stageKind: CrmStageKind.OPEN }, take: 2 });
    return open.length === 1 ? open[0] : null;
  }

  /** Writes a new quotation into the deal it was made for. */
  async made(setup: CrmSetup, dealId: string, quotation: { id: string; quoteNumber: string; totalValue: Prisma.Decimal | null }, actorId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const deal = await this.lock(tx, dealId);
      if (!deal) return;
      const was = await measure(tx, deal);
      const changed = deal.stageKind === CrmStageKind.OPEN && quotation.totalValue !== null ? await tx.crmDeal.update({ where: { id: deal.id }, data: { value: quotation.totalValue } }) : deal;
      await this.approvals.changed(tx, setup, was, changed, null);
      const first = await addDealEvent(tx, setup, changed, 'QUOTATION', actorId, { sourceKey: `made:${quotation.id}`, data: { quotationId: quotation.id, number: quotation.quoteNumber, state: 'MADE', total: quotation.totalValue?.toString() ?? '' } });
      // The lead's page lists its quotations from its own history.
      if (first && deal.leadId) await addEvent(tx, { id: deal.leadId, companyId: deal.companyId }, 'QUOTATION', actorId, { data: { quotationId: quotation.id, number: quotation.quoteNumber, total: quotation.totalValue?.toString() ?? '' } });
    });
  }

  /** Writes what happened to a quotation into its deal, and moves the deal to won when it became an order. */
  async apply(news: QuotationNews): Promise<void> {
    const dealId = news.dealId;
    if (!dealId) return this.applyToLead(news);
    const { document: setup } = await this.setups.live(news.companyId);
    await this.prisma.$transaction(async (tx) => {
      const deal = await this.lock(tx, dealId);
      if (!deal || deal.companyId !== news.companyId) return;
      const quotation = await tx.salesQuotationHeader.findFirst({ where: { id: news.quotationId, crmDealId: deal.id }, include: { salesOrder: { select: { soNumber: true } } } });
      if (!quotation && !news.deleted) return;
      // The total of the newest quotation that is still alive is what the deal is worth.
      const newest = await tx.salesQuotationHeader.findFirst({ where: { crmDealId: deal.id, status: { not: SalesQuotationStatus.CANCELLED } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } });
      const worth = quotation && deal.stageKind === CrmStageKind.OPEN && newest?.id === quotation.id && COUNTS.includes(news.status) && quotation.totalValue !== null;
      const was = await measure(tx, deal);
      const changed = worth ? await tx.crmDeal.update({ where: { id: deal.id }, data: { value: quotation.totalValue } }) : deal;
      if (worth) await this.approvals.changed(tx, setup, was, changed, null);
      // Written once: news that comes twice must not move a deal that somebody has moved back.
      const first = await addDealEvent(tx, setup, changed, 'QUOTATION', null, { sourceKey: news.eventId, data: { quotationId: news.quotationId, number: news.number, state: news.status, total: news.total } });
      if (!first || news.status !== SalesQuotationStatus.CONVERTED || !quotation?.salesOrder || changed.stageKind !== CrmStageKind.OPEN) return;
      const won = setup.pipelines.find((one) => one.key === changed.pipelineKey)?.stages.find((one) => one.active && one.kind === CrmStageKind.WON);
      if (!won) return;
      // The order is a fact, so the deal is won; what the stage asks for and was not there is written down.
      const missing = await skipped(tx, setup, changed, won);
      // It may be in the Bin: a sale that happened is no rubbish, so the deal and its lead come out first.
      await takeOut(tx, setup, changed, `Order ${quotation.salesOrder.soNumber}`);
      await moveIn(tx, setup, changed, won, null, { data: { automatic: true, order: quotation.salesOrder.soNumber, ...(missing ? { missing } : {}) } });
    });
  }

  /** A quotation made from a lead with no deal: what happened goes into the lead's history. */
  private async applyToLead(news: QuotationNews): Promise<void> {
    const leadId = news.leadId;
    if (!leadId) return;
    await this.prisma.$transaction(async (tx) => {
      if (!news.deleted && (await tx.salesQuotationHeader.count({ where: { id: news.quotationId, crmLeadId: leadId } })) === 0) return;
      await this.tellLead(tx, news.companyId, leadId, news.eventId, { quotationId: news.quotationId, number: news.number, state: news.status, total: news.total });
    });
  }

  /** One line in the lead's history, once for each piece of news, however often it arrives. */
  private async tellLead(tx: Tx, companyId: string, leadId: string, sourceKey: string, data: { quotationId: string; number: string; state: string; total: string }): Promise<boolean> {
    await tx.$queryRaw`SELECT 1 FROM crm_leads WHERE id = ${leadId}::uuid FOR UPDATE`;
    if ((await tx.crmLead.count({ where: { id: leadId, companyId } })) === 0) return false;
    if ((await tx.crmLeadEvent.count({ where: { leadId, type: 'QUOTATION', data: { path: ['sourceKey'], equals: sourceKey } } })) > 0) return false;
    await addEvent(tx, { id: leadId, companyId }, 'QUOTATION', null, { data: { ...data, sourceKey } });
    return true;
  }

  /** Writes into the deal or the lead of each sent quotation that it has run out. Run by the clock: nothing sends it. */
  async expire(now = new Date()): Promise<number> {
    const due = await TenantContext.runWithSystemAccess(() =>
      this.prisma.salesQuotationHeader.findMany({
        // A month back is plenty for an hourly run, and keeps old ones out of the way.
        where: { OR: [{ crmDealId: { not: null } }, { crmLeadId: { not: null } }], status: SalesQuotationStatus.SENT, validUntil: { lt: now, gte: new Date(now.getTime() - 31 * DAY) } },
        select: { id: true, crmDealId: true, crmLeadId: true, quoteNumber: true, validUntil: true, totalValue: true, shop: { select: { companyId: true } } },
        orderBy: { validUntil: 'desc' }, take: 2000,
      }),
    );
    let written = 0;
    for (const row of due) {
      const companyId = row.shop.companyId;
      if (!companyId) continue;
      written += await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
        if (row.validUntil! >= (await companyToday(this.prisma, companyId, now))) return 0;
        const { document: setup } = await this.setups.live(companyId);
        return this.prisma.$transaction(async (tx) => {
          const sourceKey = `expired:${row.id}:${row.validUntil!.toISOString().slice(0, 10)}`;
          const data = { quotationId: row.id, number: row.quoteNumber, state: 'EXPIRED', total: row.totalValue?.toString() ?? '' };
          if (!row.crmDealId) return (await this.tellLead(tx, companyId, row.crmLeadId!, sourceKey, data)) ? 1 : 0;
          const deal = await this.lock(tx, row.crmDealId);
          return deal && (await addDealEvent(tx, setup, deal, 'QUOTATION', null, { sourceKey, data })) ? 1 : 0;
        });
      });
    }
    return written;
  }

  private async lock(tx: Tx, dealId: string): Promise<CrmDeal | null> {
    await tx.$queryRaw`SELECT 1 FROM crm_deals WHERE id = ${dealId}::uuid FOR UPDATE`;
    return tx.crmDeal.findUnique({ where: { id: dealId } });
  }
}
