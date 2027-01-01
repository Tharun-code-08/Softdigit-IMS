import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InvoiceStatus, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { formatEmailMoney } from '../../common/mail/email-formatters';
import { toE164 } from '../../common/otp/phone';
import { documentCurrency, receiptCurrencyRefusal } from '../../common/utils/base-currency';
import { isWalkInCustomer } from '../../common/utils/casual-parties';
import { DocumentPdfService } from '../../common/pdf/document-pdf.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  DOCUMENT_WHATSAPP_QUEUE,
  MAX_SEND_ATTEMPTS,
  MAX_TEMPLATE_WAITS,
  SEND_RETRY_BASE_MS,
  TEMPLATE_WAIT_MS,
  type DocumentWhatsAppJob,
  type DocumentWhatsAppTrigger,
} from './document-whatsapp.constants';
import { MetaGraphClient, MetaGraphError } from './meta-graph.client';
import type { WhatsAppDocumentKind } from './whatsapp-business.constants';
import { stoppedInCrm } from '../../common/contact/crm-stops';
import { WhatsAppBusinessService } from './whatsapp-business.service';
import { templateSendComponents, type DocumentMessageFacts } from './whatsapp-templates';
import { WhatsAppTemplatesService } from './whatsapp-templates.service';

/** What sending a document needs to know about it, read fresh when it is queued and when it is sent. */
export type DocumentFacts = DocumentMessageFacts & {
  companyId: string;
  /** Null for a walk-in buyer: the shop's walk-in customer is shared, so nothing is kept against it. */
  customerId: string | null;
  /** The buyer's mobile number as stored (any format). */
  phone: string | null;
  /** Why this document must not be sent now (e.g. a voided invoice); null when it may. */
  blocked: string | null;
};

/** Meta errors worth trying again: rate limits, Meta's own outages, timeouts. */
const RETRYABLE_META_CODES = new Set([4, 80007, 130429, 131000, 131016, 131056, 133004]);

export function isRetryableMetaError(err: unknown): boolean {
  if (!(err instanceof MetaGraphError)) return true;
  if (err.status >= 500 || err.status === 429) return true;
  return err.code !== undefined && RETRYABLE_META_CODES.has(err.code);
}

/** E.164 digits without "+", as Meta's `to` takes them; null when the number cannot be a mobile number. */
export function whatsAppRecipient(phone: string | null): string | null {
  if (!phone) return null;
  const e164 = toE164(phone);
  return e164 ? e164.slice(1) : null;
}

/**
 * Customer documents sent on the workspace's own WhatsApp number. A document is queued when it
 * is created (if the workspace chose its kind and has a number connected); a background job
 * renders the PDF, uploads it to the number and sends the approved template with it.
 * Every attempt is kept in document_whatsapp_outbox so the shop can see what happened.
 */
@Injectable()
export class DocumentWhatsAppService {
  private readonly logger = new Logger(DocumentWhatsAppService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly business: WhatsAppBusinessService,
    private readonly templates: WhatsAppTemplatesService,
    private readonly graph: MetaGraphClient,
    private readonly documentPdf: DocumentPdfService,
    @InjectQueue(DOCUMENT_WHATSAPP_QUEUE) private readonly queue: Queue<DocumentWhatsAppJob>,
  ) {}

  /**
   * Queues a newly created document for WhatsApp, when the workspace sends this kind. Never throws:
   * a WhatsApp problem must not undo or fail the document itself.
   */
  async queueAuto(actorId: string | null, kind: WhatsAppDocumentKind, entityId: string): Promise<void> {
    try {
      await this.queue_(actorId, kind, entityId, 'AUTO');
    } catch (err) {
      this.logger.warn(`Queueing ${kind} ${entityId} for WhatsApp failed: ${(err as Error).message}`);
    }
  }

  /**
   * The customer's number (with "+") when this document would go out on WhatsApp now: the
   * workspace sends this kind automatically (or, with `anyKind`, has a number connected at all),
   * the customer has a mobile number and has not opted out. Null otherwise. Never throws.
   */
  async deliverableTo(kind: WhatsAppDocumentKind, entityId: string, options: { anyKind?: boolean } = {}): Promise<string | null> {
    try {
      const facts = await this.loadFacts(kind, entityId);
      if (!facts || facts.blocked) return null;
      if (!(await this.business.credentialsFor(facts.companyId, kind, options))) return null;
      const recipient = whatsAppRecipient(facts.phone);
      if (!recipient || (await this.optedOut(facts))) return null;
      return `+${recipient}`;
    } catch (err) {
      this.logger.warn(`Checking WhatsApp for ${kind} ${entityId} failed: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Sends a document now, from its page: the first time (MANUAL) or again (RESEND). Unlike automatic
   * sends it works for any document kind, and it says why when it cannot send.
   *
   * `mobile` is the number a walk-in buyer gave for this bill. It is used for an invoice or a till bill of the shared
   * walk-in customer only, and kept on the send itself; a named customer's bill goes to the number saved for them.
   */
  async sendNow(actorId: string, kind: WhatsAppDocumentKind, entityId: string, mobile?: string) {
    const saved = await this.loadFacts(kind, entityId);
    if (!saved) throw new NotFoundException('Document not found');
    const typed = !saved.customerId && (kind === 'invoice' || kind === 'pos-bill') ? mobile?.trim() : undefined;
    if (typed && !whatsAppRecipient(typed)) throw new BadRequestException('Enter a valid mobile number.');
    const facts = typed ? { ...saved, phone: typed } : saved;
    if (facts.blocked) throw new BadRequestException(facts.blocked);
    if (!(await this.business.credentialsFor(facts.companyId, kind, { anyKind: true }))) {
      throw new BadRequestException('Connect your WhatsApp Business number in Settings → WhatsApp first.');
    }
    if (await this.optedOut(facts)) throw new BadRequestException('The customer asked not to get WhatsApp messages.');
    if (!whatsAppRecipient(facts.phone)) throw new BadRequestException('Add the customer’s mobile number first.');
    const earlier = await this.prisma.documentWhatsAppOutbox.count({ where: { entityType: kind, entityId, status: { not: 'SKIPPED' } } });
    const row = await this.queue_(actorId, kind, entityId, earlier > 0 ? 'RESEND' : 'MANUAL', facts);
    return this.toHistoryRow(row!);
  }

  private async queue_(
    actorId: string | null,
    kind: WhatsAppDocumentKind,
    entityId: string,
    trigger: DocumentWhatsAppTrigger,
    known?: DocumentFacts,
  ) {
    const facts = known ?? (await this.loadFacts(kind, entityId));
    if (!facts || facts.blocked) return null;
    if (!(await this.business.credentialsFor(facts.companyId, kind, { anyKind: trigger !== 'AUTO' }))) return null;

    const recipient = whatsAppRecipient(facts.phone);
    const optedOut = await this.optedOut(facts);
    const skipped = optedOut ? 'The customer asked not to get WhatsApp messages.' : !recipient ? 'The customer has no valid mobile number.' : null;

    let row;
    try {
      row = await this.prisma.documentWhatsAppOutbox.create({
        data: {
          companyId: facts.companyId,
          entityType: kind,
          entityId,
          documentNumber: facts.documentNumber,
          customerId: facts.customerId,
          recipient,
          status: skipped ? 'SKIPPED' : 'QUEUED',
          lastError: skipped,
          trigger,
          createdById: actorId,
        },
      });
    } catch (err) {
      // Already queued automatically once (a replayed create, or the e-invoice path after the IRN).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
      throw err;
    }
    if (!skipped) await this.enqueue({ outboxId: row.id }, 0);
    return row;
  }

  private enqueue(data: DocumentWhatsAppJob, delay: number) {
    return this.queue.add('send', data, {
      jobId: `document-whatsapp-${data.outboxId}-${Date.now()}`,
      delay,
      removeOnComplete: true,
      removeOnFail: 100,
    });
  }

  /** One try at sending a queued document (the background job). */
  async process(job: DocumentWhatsAppJob): Promise<void> {
    const row = await this.prisma.documentWhatsAppOutbox.findUnique({ where: { id: job.outboxId } });
    if (!row || row.status !== 'QUEUED' || !row.recipient) return;
    const kind = row.entityType as WhatsAppDocumentKind;
    const finish = (status: 'SKIPPED' | 'FAILED', lastError: string) =>
      this.prisma.documentWhatsAppOutbox.update({ where: { id: row.id }, data: { status, lastError } });

    const creds = await this.business.credentialsFor(row.companyId, kind, { anyKind: row.trigger !== 'AUTO' });
    if (!creds) return void (await finish('SKIPPED', 'WhatsApp was disconnected, or this document type was turned off, before it was sent.'));
    const facts = await this.loadFacts(kind, row.entityId);
    if (!facts) return void (await finish('SKIPPED', 'The document no longer exists.'));
    if (facts.blocked) return void (await finish('SKIPPED', facts.blocked));
    // A walk-in buyer's number is on the send itself: the bill may name another one, or none.
    if (await this.optedOut(facts.customerId ? facts : { ...facts, phone: `+${row.recipient}` })) {
      return void (await finish('SKIPPED', 'The customer asked not to get WhatsApp messages.'));
    }

    const template = await this.templates.ensure(creds, kind);
    if (WhatsAppTemplatesService.isRefused(template)) {
      return void (await finish('FAILED', `Meta did not approve the message template${template.rejectedReason ? `: ${template.rejectedReason}` : ''}.`));
    }
    if (template.status !== 'APPROVED') {
      const waits = (job.templateWaits ?? 0) + 1;
      if (waits > MAX_TEMPLATE_WAITS) return void (await finish('FAILED', 'Meta has not approved the message template yet.'));
      await this.prisma.documentWhatsAppOutbox.update({
        where: { id: row.id },
        data: { lastError: template.status === 'FAILED' ? template.rejectedReason : 'Waiting for Meta to approve the message template.' },
      });
      await this.enqueue({ outboxId: row.id, templateWaits: waits }, TEMPLATE_WAIT_MS);
      return;
    }

    const attempts = row.attempts + 1;
    await this.prisma.documentWhatsAppOutbox.update({ where: { id: row.id }, data: { attempts } });
    try {
      const pdf = await this.renderPdf(kind, row.entityId);
      const mediaId = await this.graph.uploadMedia(creds.phoneNumberId, creds.accessToken, pdf.buffer, pdf.filename, 'application/pdf');
      const messageId = await this.graph.sendTemplate(
        creds.phoneNumberId,
        creds.accessToken,
        row.recipient,
        template.name,
        template.language,
        templateSendComponents(kind, mediaId, pdf.filename, facts),
      );
      await this.prisma.documentWhatsAppOutbox.update({
        where: { id: row.id },
        data: { status: 'SENT', providerMessageId: messageId, senderPhoneNumberId: creds.phoneNumberId, sentAt: new Date(), lastError: null },
      });
    } catch (err) {
      const message = (err as Error).message || 'Sending failed';
      if (!isRetryableMetaError(err) || attempts >= MAX_SEND_ATTEMPTS) {
        await finish('FAILED', message);
        this.logger.warn(`WhatsApp ${kind} ${row.documentNumber} failed for company ${row.companyId}: ${message}`);
        return;
      }
      await this.prisma.documentWhatsAppOutbox.update({ where: { id: row.id }, data: { lastError: message } });
      await this.enqueue({ outboxId: row.id }, SEND_RETRY_BASE_MS * attempts);
    }
  }

  /** The document's WhatsApp sends, newest first, and whether it can be sent from its page now. */
  async history(companyId: string, kind: WhatsAppDocumentKind, entityId: string) {
    const [rows, available] = await Promise.all([
      // An invoice made at the till also shows the bill sent for it.
      this.prisma.documentWhatsAppOutbox.findMany({ where: { entityType: kind === 'invoice' ? { in: ['invoice', 'pos-bill'] } : kind, entityId }, orderBy: { createdAt: 'desc' }, take: 20 }),
      this.business.canSendDocuments(companyId),
    ]);
    return { available, history: rows.map((row) => this.toHistoryRow(row)) };
  }

  private toHistoryRow(row: {
    id: string;
    recipient: string | null;
    status: string;
    trigger: string;
    lastError: string | null;
    sentAt: Date | null;
    deliveredAt: Date | null;
    readAt: Date | null;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      recipient: row.recipient ? `+${row.recipient}` : null,
      status: row.status,
      trigger: row.trigger,
      lastError: row.lastError,
      sentAt: row.sentAt,
      deliveredAt: row.deliveredAt,
      readAt: row.readAt,
      createdAt: row.createdAt,
    };
  }

  /**
   * Whether the customer gets WhatsApp messages from this shop. Unset means yes for documents
   * (the customer gave their number for them) until they reply STOP or the shop switches it off.
   */
  async consent(companyId: string, customerId: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, phone: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    const row = await this.prisma.customerContactChannel.findUnique({
      where: { customerId_channel: { customerId, channel: 'WHATSAPP' } },
      select: { consentState: true, consentAt: true },
    });
    const number = whatsAppRecipient(customer.phone);
    return {
      available: await this.business.canSendDocuments(companyId),
      number: number ? `+${number}` : null,
      state: (row?.consentState ?? 'PENDING') as 'PENDING' | 'OPTED_IN' | 'OPTED_OUT',
      allowed: row?.consentState !== 'OPTED_OUT',
      changedAt: row?.consentAt ?? null,
    };
  }

  /** The shop records the customer's choice (for example, asked at the counter). */
  async setConsent(companyId: string, customerId: string, allowed: boolean) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, phone: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    const number = whatsAppRecipient(customer.phone);
    if (!number) throw new BadRequestException('Add the customer’s mobile number first.');
    const state = allowed ? 'OPTED_IN' : 'OPTED_OUT';
    const now = new Date();
    await this.prisma.customerContactChannel.upsert({
      where: { customerId_channel: { customerId, channel: 'WHATSAPP' } },
      create: { companyId, customerId, channel: 'WHATSAPP', address: number, consentState: state, consentAt: now },
      update: { address: number, consentState: state, consentAt: now },
    });
    return this.consent(companyId, customerId);
  }

  /** A walk-in buyer's STOP is kept by number; a customer's on their record. */
  private async optedOut(facts: DocumentFacts): Promise<boolean> {
    // Said to staff in the CRM (common/contact/crm-stops.ts).
    if (await stoppedInCrm(this.prisma, facts.companyId, 'WHATSAPP', facts.phone)) return true;
    if (facts.customerId) return this.customerOptedOut(facts.customerId);
    const number = whatsAppRecipient(facts.phone);
    if (!number) return false;
    const settings = await this.prisma.whatsAppDocumentSettings.findUnique({ where: { companyId: facts.companyId }, select: { optedOutNumbers: true } });
    return Boolean(settings?.optedOutNumbers.includes(number));
  }

  private async customerOptedOut(customerId: string): Promise<boolean> {
    const row = await this.prisma.customerContactChannel.findUnique({
      where: { customerId_channel: { customerId, channel: 'WHATSAPP' } },
      select: { consentState: true },
    });
    return row?.consentState === 'OPTED_OUT';
  }

  private renderPdf(kind: WhatsAppDocumentKind, entityId: string) {
    switch (kind) {
      case 'invoice':
        return this.documentPdf.renderInvoicePdfByIdWithRetry(entityId);
      case 'payment':
        return this.documentPdf.renderPaymentReceiptPdfByIdWithRetry(entityId);
      case 'sales-order':
        return this.documentPdf.renderSalesOrderPdfByIdWithRetry(entityId);
      case 'sales-quotation':
        return this.documentPdf.renderSalesQuotationPdfByIdWithRetry(entityId);
      case 'pos-bill':
        return this.documentPdf.renderPosBillPdfByIdWithRetry(entityId);
    }
  }

  /** The amount as the message says it, in the money the document is in. */
  private async amountOf(value: Prisma.Decimal | number, document: Parameters<typeof documentCurrency>[1]): Promise<string> {
    return formatEmailMoney(value, await documentCurrency(this.prisma, document));
  }

  /** The facts a message about this document needs; null when the document does not exist. */
  async loadFacts(kind: WhatsAppDocumentKind, entityId: string): Promise<DocumentFacts | null> {
    const customer = { select: { id: true, customerCode: true, customerName: true, phone: true } } as const;
    const shop = { select: { companyId: true, company: { select: { companyName: true } } } } as const;
    const walkInBuyer = { walkInName: true, walkInPhone: true } as const;
    const base = (row: {
      customer: { id: string; customerCode: string; customerName: string; phone: string | null };
      shop: { companyId: string | null; company: { companyName: string } | null };
      walkIn?: { walkInName: string | null; walkInPhone: string | null };
    }) => {
      if (!row.shop.companyId) return null;
      // A walk-in buyer's name and number are on the sale, not on the shared walk-in customer.
      const walkIn = isWalkInCustomer(row.customer);
      return {
        companyId: row.shop.companyId,
        customerId: walkIn ? null : row.customer.id,
        customerName: (walkIn && row.walkIn?.walkInName) || row.customer.customerName,
        phone: walkIn ? (row.walkIn?.walkInPhone ?? null) : row.customer.phone,
        businessName: row.shop.company?.companyName ?? '',
      };
    };

    switch (kind) {
      case 'invoice':
      case 'pos-bill': {
        const row = await this.prisma.invoiceHeader.findUnique({
          where: { id: entityId },
          select: { invoiceNumber: true, totalValue: true, status: true, shopId: true, currency: true, fxRateUsed: true, customer, shop, ...walkInBuyer },
        });
        const common = row && base({ ...row, walkIn: row });
        if (!row || !common) return null;
        const blocked =
          row.status === InvoiceStatus.VOID
            ? 'The invoice was voided.'
            : row.status === InvoiceStatus.DRAFT
              ? 'The invoice is still a draft.'
              : kind === 'pos-bill'
                ? await receiptCurrencyRefusal(this.prisma, row)
                : null;
        return { ...common, documentNumber: row.invoiceNumber, amount: await this.amountOf(row.totalValue, row), blocked };
      }
      case 'payment': {
        const row = await this.prisma.paymentReceipt.findUnique({
          where: { id: entityId },
          select: { receiptNumber: true, amount: true, reversedAt: true, shopId: true, currency: true, fxRateUsed: true, shop, invoice: { select: { invoiceNumber: true, customer, ...walkInBuyer } } },
        });
        const common = row && base({ customer: row.invoice.customer, shop: row.shop, walkIn: row.invoice });
        if (!row || !common) return null;
        return {
          ...common,
          documentNumber: row.receiptNumber,
          amount: await this.amountOf(row.amount, row),
          invoiceNumber: row.invoice.invoiceNumber,
          blocked: row.reversedAt ? 'The payment was reversed.' : null,
        };
      }
      case 'sales-order': {
        const row = await this.prisma.salesOrderHeader.findUnique({ where: { id: entityId }, select: { soNumber: true, totalValue: true, shopId: true, currency: true, fxRateUsed: true, customer, shop } });
        const common = row && base(row);
        if (!row || !common) return null;
        return { ...common, documentNumber: row.soNumber, amount: await this.amountOf(row.totalValue ?? 0, row), blocked: null };
      }
      case 'sales-quotation': {
        const row = await this.prisma.salesQuotationHeader.findUnique({ where: { id: entityId }, select: { quoteNumber: true, totalValue: true, shopId: true, customer, shop } });
        const common = row && base(row);
        if (!row || !common) return null;
        return { ...common, documentNumber: row.quoteNumber, amount: await this.amountOf(row.totalValue ?? 0, row), blocked: null };
      }
    }
  }
}
