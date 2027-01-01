import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { isCompanySuspended } from '../../../common/auth/company-suspension';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { typedText } from '../forms/form-content';
import type { FeedbackView } from '../forms/form-page';
import { CrmSetupService } from '../setup/crm-setup.service';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { BAD_RATING } from './care-kinds';
import { hashOfToken } from './care-sweep.service';
import { askedTicket, makeTicket, openedAgain } from './tickets';

const closed = () => new NotFoundException('This question is not open any more.');

/** The answer of a customer who opened their link (#1098). The link is the proof of who it is; it works once. */
@Injectable()
export class FeedbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
    private readonly setups: CrmSetupService,
    private readonly outbox: OutboxService,
  ) {}

  private async open(token: string) {
    const row = token.length > 64 ? null : await TenantContext.runWithSystemAccess(async () => await this.prisma.crmFeedback.findUnique({ where: { tokenHash: hashOfToken(token) }, include: { item: { select: { kind: true, sourceKey: true } } } }));
    if (!row || row.answeredAt || row.expiresAt < new Date() || (await isCompanySuspended(this.prisma, row.companyId)) || !(await this.modules.isEnabled(row.companyId, null, 'crm'))) throw closed();
    const [{ document }, shop] = await this.in(row.companyId, () => Promise.all([this.setups.live(row.companyId), this.prisma.shop.findUnique({ where: { id: row.shopId }, select: { shopName: true, company: { select: { companyName: true } } } })]));
    if (!document.features.care || !shop) throw closed();
    // The name of a branch alone may say nothing to a customer.
    return { row, setup: document, asks: row.item.kind === 'SOLVED' ? ('solved' as const) : ('sale' as const), shop: shop.company && shop.company.companyName !== shop.shopName ? `${shop.company.companyName}, ${shop.shopName}` : shop.shopName };
  }

  private in<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  }

  async page(token: string): Promise<FeedbackView> {
    const { shop, asks } = await this.open(token);
    return { shop, asks };
  }

  /** The page again when no choice was made, else the thanks. */
  async submit(token: string, body: Record<string, unknown>): Promise<{ view: FeedbackView } | { shop: string }> {
    const { row, setup, shop, asks } = await this.open(token);
    const words = typedText(body.words, 1000);
    const rating = typeof body.rating === 'string' && /^[1-5]$/.test(body.rating) ? Number(body.rating) : null;
    if (rating === null) return { view: { shop, asks, error: asks === 'solved' ? 'Please choose yes or no.' : 'Please choose one of the five.', words: words ?? '' } };
    await this.in(row.companyId, () => this.prisma.$transaction(async (tx) => {
      const mine = await tx.crmFeedback.updateMany({ where: { id: row.id, answeredAt: null }, data: { rating, words, answeredAt: new Date() } });
      if (mine.count === 0) throw new BadRequestException('It was answered already');
      if (asks === 'solved') await this.aboutTicket(tx, setup, row.companyId, askedTicket(row.item.sourceKey).id, rating <= BAD_RATING, words);
      else if (rating <= BAD_RATING) await makeTicket(tx, setup, { companyId: row.companyId, shopId: row.shopId, customerId: row.customerId, feedbackId: row.id, text: words ?? 'A bad mark without a word: ask what happened' });
    }));
    return { shop };
  }

  /** "No, it is not solved" opens the same ticket again, and whoever had it is told. A second ticket would split the story. */
  private async aboutTicket(tx: Prisma.TransactionClient, setup: CrmSetup, companyId: string, id: string, again: boolean, words: string | null): Promise<void> {
    const ticket = await tx.crmComplaint.findFirst({ where: { id, companyId }, include: { customer: { select: { customerName: true } } } });
    if (!ticket) return;
    const note = words ?? (again ? 'Not solved' : 'Solved');
    // Opened again by staff meanwhile: only what the customer says is added.
    const opens = again && ticket.state === 'SOLVED';
    await tx.crmComplaint.update({ where: { id }, data: { customerNote: note, ...(opens ? { state: ticket.ownerId ? 'WORKING' : 'OPEN', ...(await openedAgain(tx, setup, ticket)) } : {}) } });
    if (opens && ticket.ownerId) await this.outbox.emit(tx, { eventType: 'crm.ticket-given', eventVersion: 1, aggregateType: 'crm_complaint', aggregateId: id, companyId, payload: { userId: ticket.ownerId, ticketId: id, ...(ticket.number ? { number: ticket.number } : {}), by: ticket.customer?.customerName ?? 'The customer', text: note, again: true } });
  }
}
