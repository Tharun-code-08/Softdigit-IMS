import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import {
  AuditAction,
  DocumentEmailStatus,
  DocumentEmailTrigger,
  Prisma,
} from '@prisma/client';
import type { DocumentEmailOutbox } from '@prisma/client';
import { Queue } from 'bullmq';
import { RequestContextStore } from '../../common/context/request-context';
import { describeMailFailure } from '../../common/mail/mail-failure';
import type { RequestUser } from '../../common/types/request-user';
import { DocumentPdfService } from '../../common/pdf/document-pdf.service';
import { MailService } from '../../common/mail/mail.service';
import type { PurchaseOrderEmailContent } from '../../common/mail/purchase-order-supplier.template';
import type { ReturnNoticeEmailContent } from '../../common/mail/return-notice.template';
import type { SalesQuotationEmailContent } from '../../common/mail/sales-quotation.template';
import type {
  GoodsReceiptSupplierEmailContent,
  InvoiceCreatedEmailContent,
  PaymentReceivedEmailContent,
  SalesOrderCustomerEmailContent,
  SupplierBillIssuedEmailContent,
  SupplierPaymentRecordedEmailContent,
} from '../../common/mail/transactional-email.templates';
import { auditRequestMetadata } from '../../common/utils/audit-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ReturnImageStorageService } from '../../common/upload/return-image-storage.service';
import { BusinessMailService, failedSenderColumns, sentSenderColumns } from '../business-mail/business-mail.service';
import type { PreparedMailPayload } from '../business-mail/business-mail.service';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import type { SentVia } from '../email-senders/email-sender.constants';
import {
  applyCompose,
  emailFingerprint,
  type DocumentEmailDraft,
  type SendExtras,
} from './document-email.compose';
import { partyEmailSuggestions, type PartyRef } from './document-email.suggestions';
import {
  DOCUMENT_EMAIL_QUEUE,
  DOCUMENT_KIND_TO_AUDIT_ENTITY,
  DUPLICATE_WINDOW_MS,
  PDF_IMMEDIATE_RETRIES,
  PDF_RETRY_DELAY_MS,
} from './document-email.constants';
import type {
  DocumentEmailHistoryRow,
  DocumentEmailPayload,
  DocumentEmailSendResult,
  DocumentEmailSummary,
  PurchaseOrderEmailPayload,
  EmailOverrides,
} from './document-email.types';

type OutboxJobData = { outboxId: string };

function extrasOf(args: SendExtras): SendExtras {
  return { compose: args.compose, draft: args.draft, party: args.party };
}

@Injectable()
export class DocumentEmailService {
  private readonly logger = new Logger(DocumentEmailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly documentPdf: DocumentPdfService,
    private readonly mail: MailService,
    private readonly emailNotifications: EmailNotificationsService,
    private readonly audit: AuditService,
    private readonly returnImages: ReturnImageStorageService,
    private readonly businessMail: BusinessMailService,
    @InjectQueue(DOCUMENT_EMAIL_QUEUE) private readonly queue: Queue<OutboxJobData>,
  ) {}

  async listHistory(entityType: string, entityId: string): Promise<DocumentEmailHistoryRow[]> {
    const rows = await this.prisma.documentEmailOutbox.findMany({
      where: { entityType, entityId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => this.serializeHistoryRow(row));
  }

  async getLatestSummary(entityType: string, entityId: string): Promise<DocumentEmailSummary | null> {
    const row = await this.prisma.documentEmailOutbox.findFirst({
      where: { entityType, entityId },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return null;
    return {
      emailStatus: row.status.toLowerCase(),
      lastRecipient: row.recipient,
      lastSentAt: row.sentAt?.toISOString() ?? null,
      lastAttachment: row.attachmentFilename,
      retryCount: row.retryCount,
      lastError: row.lastError,
    };
  }

  /**
   * Send purchase order email with required PDF attachment.
   * Never sends body-only email; queues background retry on PDF/send failure.
   */
  async sendPurchaseOrderEmail(
    user: RequestUser,
    args: SendExtras & {
      poId: string;
      companyId: string;
      shopId: string;
      recipient: string;
      content: PurchaseOrderEmailContent;
      prepared: EmailOverrides;
      documentNumber: string;
      trigger: DocumentEmailTrigger;
    },
  ): Promise<DocumentEmailSendResult> {
    const payload: PurchaseOrderEmailPayload = {
      kind: 'purchase-order',
      content: args.content,
      overrides: args.prepared,
    };

    return this.enqueueDocumentEmail(
      user,
      {
        ...extrasOf(args),
        entityType: 'purchase-order',
        entityId: args.poId,
        documentNumber: args.documentNumber,
        templateId: 'purchase_order_supplier',
        companyId: args.companyId,
        shopId: args.shopId,
        recipient: args.recipient,
        payload,
        trigger: args.trigger,
      },
      { asyncOnly: true },
    );
  }

  async sendInvoiceEmail(
    user: RequestUser,
    args: SendExtras & {
      invoiceId: string;
      companyId: string;
      shopId: string;
      recipient: string;
      content: InvoiceCreatedEmailContent;
      prepared: EmailOverrides;
      documentNumber: string;
      trigger: DocumentEmailTrigger;
    },
  ): Promise<DocumentEmailSendResult> {
    return this.enqueueDocumentEmail(user, {
      ...extrasOf(args),
        entityType: 'invoice',
      entityId: args.invoiceId,
      documentNumber: args.documentNumber,
      templateId: 'invoice_created',
      companyId: args.companyId,
      shopId: args.shopId,
      recipient: args.recipient,
      payload: { kind: 'invoice', content: args.content, overrides: args.prepared },
      trigger: args.trigger,
    });
  }

  async sendPaymentEmail(
    user: RequestUser,
    args: SendExtras & {
      paymentId: string;
      companyId: string;
      shopId: string;
      recipient: string;
      content: PaymentReceivedEmailContent;
      prepared: EmailOverrides;
      documentNumber: string;
      trigger: DocumentEmailTrigger;
    },
  ): Promise<DocumentEmailSendResult> {
    return this.enqueueDocumentEmail(user, {
      ...extrasOf(args),
        entityType: 'payment',
      entityId: args.paymentId,
      documentNumber: args.documentNumber,
      templateId: 'payment_received',
      companyId: args.companyId,
      shopId: args.shopId,
      recipient: args.recipient,
      payload: { kind: 'payment', content: args.content, overrides: args.prepared },
      trigger: args.trigger,
    });
  }

  async sendSalesOrderEmail(
    user: RequestUser,
    args: SendExtras & {
      salesOrderId: string;
      companyId: string;
      shopId: string;
      recipient: string;
      content: SalesOrderCustomerEmailContent;
      prepared: EmailOverrides;
      documentNumber: string;
      trigger: DocumentEmailTrigger;
    },
  ): Promise<DocumentEmailSendResult> {
    return this.enqueueDocumentEmail(user, {
      ...extrasOf(args),
        entityType: 'sales-order',
      entityId: args.salesOrderId,
      documentNumber: args.documentNumber,
      templateId: 'sales_order_customer',
      companyId: args.companyId,
      shopId: args.shopId,
      recipient: args.recipient,
      payload: { kind: 'sales-order', content: args.content, overrides: args.prepared },
      trigger: args.trigger,
    });
  }

  async sendSupplierBillEmail(
    user: RequestUser,
    args: SendExtras & {
      billId: string;
      companyId: string;
      shopId: string;
      recipient: string;
      content: SupplierBillIssuedEmailContent;
      prepared: EmailOverrides;
      documentNumber: string;
      trigger: DocumentEmailTrigger;
    },
  ): Promise<DocumentEmailSendResult> {
    return this.enqueueDocumentEmail(user, {
      ...extrasOf(args),
        entityType: 'supplier-bill',
      entityId: args.billId,
      documentNumber: args.documentNumber,
      templateId: 'supplier_bill_issued',
      companyId: args.companyId,
      shopId: args.shopId,
      recipient: args.recipient,
      payload: { kind: 'supplier-bill', content: args.content, overrides: args.prepared },
      trigger: args.trigger,
    });
  }

  async sendSupplierPaymentEmail(
    user: RequestUser,
    args: SendExtras & {
      paymentId: string;
      companyId: string;
      shopId: string;
      recipient: string;
      content: SupplierPaymentRecordedEmailContent;
      prepared: EmailOverrides;
      documentNumber: string;
      trigger: DocumentEmailTrigger;
    },
  ): Promise<DocumentEmailSendResult> {
    return this.enqueueDocumentEmail(user, {
      ...extrasOf(args),
        entityType: 'supplier-payment',
      entityId: args.paymentId,
      documentNumber: args.documentNumber,
      templateId: 'supplier_payment_recorded',
      companyId: args.companyId,
      shopId: args.shopId,
      recipient: args.recipient,
      payload: { kind: 'supplier-payment', content: args.content, overrides: args.prepared },
      trigger: args.trigger,
    });
  }

  async sendGoodsReceiptEmail(
    user: RequestUser,
    args: SendExtras & {
      grId: string;
      companyId: string;
      shopId: string;
      recipient: string;
      content: GoodsReceiptSupplierEmailContent;
      prepared: EmailOverrides;
      documentNumber: string;
      trigger: DocumentEmailTrigger;
    },
  ): Promise<DocumentEmailSendResult> {
    return this.enqueueDocumentEmail(user, {
      ...extrasOf(args),
        entityType: 'goods-receipt',
      entityId: args.grId,
      documentNumber: args.documentNumber,
      templateId: 'goods_receipt_supplier',
      companyId: args.companyId,
      shopId: args.shopId,
      recipient: args.recipient,
      payload: { kind: 'goods-receipt', content: args.content, overrides: args.prepared },
      trigger: args.trigger,
    });
  }

  async sendSalesQuotationEmail(
    user: RequestUser,
    args: SendExtras & {
      quoteId: string;
      companyId: string;
      shopId: string;
      recipient: string;
      content: SalesQuotationEmailContent;
      prepared: EmailOverrides;
      documentNumber: string;
      trigger: DocumentEmailTrigger;
    },
  ): Promise<DocumentEmailSendResult> {
    return this.enqueueDocumentEmail(user, {
      ...extrasOf(args),
        entityType: 'sales-quotation',
      entityId: args.quoteId,
      documentNumber: args.documentNumber,
      templateId: 'sales_quotation_customer',
      companyId: args.companyId,
      shopId: args.shopId,
      recipient: args.recipient,
      payload: { kind: 'sales-quotation', content: args.content, overrides: args.prepared },
      trigger: args.trigger,
    });
  }

  async sendGoodsReturnEmail(
    user: RequestUser,
    args: SendExtras & {
      returnId: string;
      companyId: string;
      shopId: string;
      recipient: string;
      content: ReturnNoticeEmailContent;
      prepared: EmailOverrides;
      documentNumber: string;
      trigger: DocumentEmailTrigger;
      cc?: string;
    },
  ): Promise<DocumentEmailSendResult> {
    return this.enqueueDocumentEmail(user, {
      ...extrasOf(args),
        entityType: 'goods-return',
      entityId: args.returnId,
      documentNumber: args.documentNumber,
      templateId: 'supplier_return_notice',
      companyId: args.companyId,
      shopId: args.shopId,
      recipient: args.recipient,
      payload: {
        kind: 'goods-return',
        content: args.content,
        overrides: args.prepared,
        cc: args.cc,
      },
      trigger: args.trigger,
    });
  }

  /**
   * Emails a document whose PDF is made while the request runs (a credit note, a statement of account).
   * Nothing stored could make the file again, so it goes with this one attempt and a refusal or failure is
   * told to the person who asked, not retried in the background. The composer works as for any document.
   */
  async sendRenderedDocument(
    user: RequestUser,
    args: SendExtras & {
      entityType: string;
      entityId: string;
      documentNumber: string;
      templateId: string;
      companyId: string;
      shopId: string;
      recipient: string;
      prepared: EmailOverrides;
      /** The business name shown as the sender when the email goes from the SoftdigitIMS address. */
      fromName?: string;
      trigger: DocumentEmailTrigger;
      pdf: () => Promise<{ buffer: Buffer; filename: string }>;
    },
  ): Promise<DocumentEmailSendResult> {
    const composed = applyCompose({ recipient: args.recipient, overrides: args.prepared, compose: args.compose, draft: args.draft });
    const recipient = composed.recipient;
    const overrides = composed.overrides;
    if (args.draft) return this.draftResult(args, recipient, overrides);

    // The same manual send again within a minute (a double click) is the same send; a changed note is not.
    if (args.trigger === DocumentEmailTrigger.MANUAL) {
      const recent = await this.prisma.documentEmailOutbox.findFirst({
        where: {
          companyId: args.companyId,
          entityType: args.entityType,
          entityId: args.entityId,
          recipient,
          subject: overrides.subject,
          bodyText: overrides.text,
          status: { not: DocumentEmailStatus.FAILED },
          createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (recent) return this.replayResult(recent);
    }

    const screened = await this.businessMail.screenRecipients(args.companyId, recipient, overrides.cc, overrides.bcc);
    const file = await args.pdf();
    const requestKey = RequestContextStore.get()?.idempotencyKey ?? null;
    const outcome = await this.businessMail.deliver({
      companyId: args.companyId,
      shopId: args.shopId,
      sentById: user.id,
      entityType: args.entityType,
      entityId: args.entityId,
      documentNumber: args.documentNumber,
      templateId: args.templateId,
      trigger: args.trigger,
      idempotencyKey: requestKey ? `${args.entityType}:${args.entityId}:${requestKey}` : null,
      message: {
        to: recipient,
        cc: screened.cc,
        bcc: screened.bcc,
        subject: overrides.subject,
        text: overrides.text,
        html: overrides.html,
        fromName: args.fromName,
        attachments: [{ filename: file.filename, content: file.buffer }],
      },
    });
    const row = {
      companyId: args.companyId,
      entityType: args.entityType,
      entityId: args.entityId,
      documentNumber: args.documentNumber,
      recipient,
      trigger: args.trigger,
      templateId: args.templateId,
    };
    if (!outcome.sent && !outcome.queued) {
      await this.writeAudit(user.id, row, 'failed', outcome.error, undefined, file.filename);
      throw new BadRequestException(outcome.error ?? 'The email could not be sent');
    }
    await this.writeAudit(user.id, row, 'sent', undefined, undefined, file.filename);
    return {
      sent: outcome.sent,
      queued: outcome.queued,
      to: recipient,
      attachment: file.filename,
      pdfAttached: true,
      emailStatus: outcome.status,
      outboxId: outcome.outboxId,
      sentVia: outcome.sentVia,
    };
  }

  private async enqueueDocumentEmail(
    user: RequestUser,
    args: {
      entityType: string;
      entityId: string;
      documentNumber: string;
      templateId: string;
      companyId: string;
      shopId: string;
      recipient: string;
      payload: DocumentEmailPayload;
      trigger: DocumentEmailTrigger;
      /** The caller's own key for this send; the request's Idempotency-Key header is used when absent. */
      idempotencyKey?: string | null;
    } & SendExtras,
    options?: { asyncOnly?: boolean },
  ): Promise<DocumentEmailSendResult> {
    const composed = applyCompose({ recipient: args.recipient, overrides: args.payload.overrides, compose: args.compose, draft: args.draft });
    const recipient = composed.recipient;
    const payload = { ...args.payload, overrides: composed.overrides } as DocumentEmailPayload;
    if (args.draft) return this.draftResult(args, recipient, composed.overrides);
    const fingerprint = emailFingerprint(recipient, composed.overrides);
    const requestKey = RequestContextStore.get()?.idempotencyKey ?? null;
    const key = args.idempotencyKey ?? (requestKey ? `${args.entityType}:${args.entityId}:${requestKey}` : null);

    // The same manual send again within a minute (a double click, a retried request) is the same send.
    // A deliberate resend (trigger RESEND) and automatic sends are never merged here.
    if (!key && args.trigger === DocumentEmailTrigger.MANUAL) {
      const recent = await this.prisma.documentEmailOutbox.findFirst({
        where: {
          companyId: args.companyId,
          entityType: args.entityType,
          entityId: args.entityId,
          recipient,
          // The same email only: a changed note, subject or copy is a different send.
          payloadJson: { path: ['fp'], equals: fingerprint },
          status: { not: DocumentEmailStatus.FAILED },
          createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (recent) return this.replayResult(recent);
    }

    let outbox: DocumentEmailOutbox;
    try {
      outbox = await this.prisma.documentEmailOutbox.create({
        data: {
          entityType: args.entityType,
          entityId: args.entityId,
          documentNumber: args.documentNumber,
          templateId: args.templateId,
          companyId: args.companyId,
          shopId: args.shopId,
          recipient,
          status: DocumentEmailStatus.PENDING_PDF,
          trigger: args.trigger,
          payloadJson: { ...payload, fp: fingerprint } as unknown as Prisma.InputJsonValue,
          subject: composed.overrides.subject,
          cc: composed.overrides.cc ?? [],
          bcc: composed.overrides.bcc ?? [],
          sentById: user.id,
          idempotencyKey: key,
        },
      });
    } catch (err) {
      if (key && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.documentEmailOutbox.findFirst({ where: { companyId: args.companyId, idempotencyKey: key } });
        if (existing) return this.replayResult(existing);
      }
      throw err;
    }

    if (options?.asyncOnly) {
      await this.queue.add(
        'retry',
        { outboxId: outbox.id },
        {
          jobId: `document-email-${outbox.id}-0`,
          removeOnComplete: true,
          removeOnFail: false,
        },
      );
      return {
        sent: false,
        queued: true,
        to: recipient,
        attachment: null,
        pdfAttached: false,
        emailStatus: 'pending_pdf',
        outboxId: outbox.id,
        message:
          'Document saved. Supplier email is queued and will be sent automatically with PDF attachment.',
      };
    }

    try {
      return await this.processOutbox(outbox.id, user.id);
    } catch (err) {
      // A refusal (no sender, paused, a blocked address, a daily limit) will not pass by waiting: the
      // person who asked is told why. Anything else is retried in the background.
      const after = await this.prisma.documentEmailOutbox.findUnique({ where: { id: outbox.id }, select: { status: true } });
      if (after?.status === DocumentEmailStatus.FAILED) throw err;
      const message = (err as Error).message ?? 'Email delivery failed';
      await this.scheduleBackgroundRetry(outbox.id, message);
      return {
        sent: false,
        queued: true,
        to: recipient,
        attachment: null,
        pdfAttached: false,
        emailStatus: 'pending_pdf',
        outboxId: outbox.id,
        message:
          'PDF generation failed and will be retried automatically. Email has not been sent.',
      };
    }
  }

  /**
   * The email as it would go out, for the composer: the standard content with the person's changes,
   * who the recipient will see as the sender, the addresses on the customer's or supplier's record,
   * and any address that is known not to work. Nothing is recorded or sent.
   */
  private async draftResult(
    args: { entityType: string; documentNumber: string; companyId: string; party?: PartyRef; recipient: string },
    recipient: string,
    overrides: EmailOverrides,
  ): Promise<DocumentEmailSendResult> {
    const [suggestions, sender] = await Promise.all([
      partyEmailSuggestions(this.prisma, args.companyId, args.party),
      this.mail.describeBusinessSender(args.companyId),
    ]);
    const warnings: string[] = [];
    if (!recipient) {
      warnings.push(
        suggestions.length
          ? 'No email address is saved on the record. Choose one of its contacts below, or type an address; it is used for this email only.'
          : 'No email address is saved on the record. Type the address to send this to; it is used for this email only and is not saved.',
      );
    }
    if (!sender) {
      warnings.push('No sender is set up for this workspace, so this email cannot be sent yet.');
    }
    const suppressed = await this.businessMail
      .screenRecipients(args.companyId, recipient, overrides.cc, overrides.bcc)
      .then((kept) => [...(overrides.cc ?? []), ...(overrides.bcc ?? [])].filter((a) => ![...kept.cc, ...kept.bcc].includes(a)))
      .catch((err) => {
        warnings.push(err instanceof Error ? err.message : 'This address cannot receive email from your workspace.');
        return [] as string[];
      });
    for (const address of suppressed) {
      warnings.push(`${address} no longer receives email from your workspace and will be left out.`);
    }
    const draft: DocumentEmailDraft = {
      to: recipient,
      cc: overrides.cc ?? [],
      bcc: overrides.bcc ?? [],
      subject: overrides.subject,
      text: overrides.text,
      html: overrides.html,
      documentNumber: args.documentNumber,
      suggestions,
      sender: {
        mode: sender?.mode ?? 'relay',
        label: sender
          ? sender.mode === 'relay'
            ? `${sender.fromName} via SoftdigitIMS`
            : `${sender.fromName} <${sender.fromEmail}>`
          : 'No sender set up',
        replyTo: sender?.replyTo ?? null,
      },
      warnings,
    };
    return {
      sent: false,
      queued: false,
      to: recipient,
      attachment: null,
      pdfAttached: false,
      emailStatus: 'draft',
      draft,
    };
  }

  /** The answer for a send that was already made (same idempotency key, or the same manual send a moment ago). */
  private replayResult(row: DocumentEmailOutbox): DocumentEmailSendResult {
    const sent = row.status === DocumentEmailStatus.SENT || row.status === DocumentEmailStatus.DELIVERED;
    return {
      sent,
      queued: !sent && row.status !== DocumentEmailStatus.FAILED,
      to: row.recipient,
      attachment: row.attachmentFilename,
      pdfAttached: Boolean(row.attachmentFilename),
      emailStatus: row.status.toLowerCase(),
      outboxId: row.id,
      message: sent ? 'This email was already sent.' : 'This email was already requested.',
      sentVia: (row.senderMode as SentVia | null) ?? undefined,
    };
  }

  async processOutbox(outboxId: string, actorUserId?: string): Promise<DocumentEmailSendResult> {
    const row = await this.prisma.documentEmailOutbox.findUnique({ where: { id: outboxId } });
    if (!row) {
      throw new BadRequestException('Email outbox entry not found');
    }
    if (row.status === DocumentEmailStatus.SENT || row.status === DocumentEmailStatus.DELIVERED) {
      return {
        sent: true,
        to: row.recipient,
        attachment: row.attachmentFilename,
        pdfAttached: Boolean(row.attachmentFilename),
        emailStatus: row.status.toLowerCase(),
        outboxId: row.id,
      };
    }
    if (row.status === DocumentEmailStatus.FAILED) {
      throw new BadRequestException(row.lastError ?? 'Email delivery failed permanently');
    }

    // Three things can reach the same row (the live job, a retry job and the sweeper): only the one
    // that takes the claim sends, so a customer never gets the same email twice.
    if (!(await this.businessMail.claim(outboxId))) {
      return {
        sent: false,
        queued: true,
        to: row.recipient,
        attachment: row.attachmentFilename,
        pdfAttached: Boolean(row.attachmentFilename),
        emailStatus: row.status.toLowerCase(),
        outboxId: row.id,
        message: 'This email is already being sent.',
      };
    }
    try {
      const payload = row.payloadJson as unknown as DocumentEmailPayload | PreparedMailPayload;
      return payload.kind === 'prepared'
        ? await this.deliverPrepared(row, payload)
        : await this.deliverDocument(row, payload, actorUserId ?? row.sentById ?? undefined);
    } finally {
      await this.businessMail.release(outboxId);
    }
  }

  /** Mail that holds its own content (RFQ invites, reminders, links): sent as stored, no PDF step. */
  private async deliverPrepared(
    row: DocumentEmailOutbox,
    payload: PreparedMailPayload,
  ): Promise<DocumentEmailSendResult> {
    if (payload.transientAttachments) {
      // The file it carried was only kept while it was being sent, so it cannot be sent from the log.
      const message = 'This email carried a file that is not kept; send it again from where it came from.';
      await this.businessMail.markFailed(row.id, { code: 'STUCK', message });
      throw new BadRequestException(message);
    }
    await this.prisma.documentEmailOutbox.update({ where: { id: row.id }, data: { status: DocumentEmailStatus.PENDING_SEND } });
    try {
      const delivery = await this.businessMail.sendPrepared(row);
      return {
        sent: true,
        to: row.recipient,
        attachment: null,
        pdfAttached: false,
        emailStatus: 'sent',
        outboxId: row.id,
        sentVia: delivery.sentVia,
      };
    } catch (err) {
      const failure = describeMailFailure(err);
      await this.prisma.documentEmailOutbox.update({ where: { id: row.id }, data: { lastError: failure.message.slice(0, 500) } });
      if (!failure.retry) await this.businessMail.markFailed(row.id, failure);
      throw err;
    }
  }

  /** Document mail: renders the PDF, then sends the stored content with it attached. */
  private async deliverDocument(
    row: DocumentEmailOutbox,
    payload: DocumentEmailPayload,
    userId: string | undefined,
  ): Promise<DocumentEmailSendResult> {
    const outboxId = row.id;
    if (!row.entityId) throw new BadRequestException('This email is not about a document');
    const entityId = row.entityId;
    // An email can wait hours for its next try. A receipt that was reversed meanwhile is not sent any more.
    if (payload.kind === 'payment' && (await this.receiptReversed(entityId))) {
      const message = 'The receipt was reversed, so this email is not sent.';
      await this.businessMail.markFailed(outboxId, { code: 'STUCK', message });
      throw new BadRequestException(message);
    }
    let pdfBuffer: Buffer;
    let pdfFilename: string;

    try {
      const pdfResult = await this.renderPdfForPayload(payload, entityId);
      pdfBuffer = pdfResult.buffer;
      pdfFilename = pdfResult.filename;
    } catch (err) {
      const message = (err as Error).message ?? 'PDF generation failed';
      await this.prisma.documentEmailOutbox.update({
        where: { id: outboxId },
        data: {
          status: DocumentEmailStatus.PENDING_PDF,
          lastError: message,
        },
      });
      if (userId) {
        await this.writeAudit(userId, row, 'failed', message, payload);
      }
      throw new Error(message, { cause: err });
    }

    await this.prisma.documentEmailOutbox.update({
      where: { id: outboxId },
      data: {
        status: DocumentEmailStatus.PENDING_SEND,
        attachmentFilename: pdfFilename,
        lastError: null,
      },
    });

    try {
      const extraAttachments =
        payload.kind === 'goods-return'
          ? await this.loadReturnImageAttachments(entityId)
          : [];
      // An address this workspace's mail already bounced to (or was reported by) is not tried again.
      const screened = await this.businessMail.screenRecipients(row.companyId, row.recipient, payload.overrides.cc, payload.overrides.bcc);
      const delivery = await this.sendMailForPayload(
        { ...payload, overrides: { ...payload.overrides, cc: screened.cc.length ? screened.cc : undefined, bcc: screened.bcc.length ? screened.bcc : undefined } } as DocumentEmailPayload,
        row.companyId,
        row.recipient,
        pdfBuffer,
        pdfFilename,
        extraAttachments,
      );

      await this.prisma.documentEmailOutbox.update({
        where: { id: outboxId },
        data: {
          status: DocumentEmailStatus.SENT,
          sentAt: new Date(),
          messageId: delivery.messageId,
          providerMessageId: delivery.providerMessageId ?? null,
          ...sentSenderColumns(delivery),
          lastError: null,
          failureCode: null,
          nextRetryAt: null,
        },
      });

      await this.emailNotifications.logDelivery({
        templateId: row.templateId,
        entityType: row.entityType,
        entityId,
        recipient: row.recipient,
        companyId: row.companyId,
      });

      if (userId) {
        await this.writeAudit(userId, row, 'sent', undefined, payload, pdfFilename);
      }

      return {
        sent: true,
        to: row.recipient,
        attachment: pdfFilename,
        pdfAttached: true,
        emailStatus: 'sent',
        outboxId: row.id,
        sentVia: delivery.sentVia,
      };
    } catch (err) {
      const failure = describeMailFailure(err);
      await this.prisma.documentEmailOutbox.update({
        where: { id: outboxId },
        data: {
          status: DocumentEmailStatus.PENDING_SEND,
          lastError: failure.message.slice(0, 500),
          // Who it was going out as, so a failed send from the platform address is still listed as one.
          ...failedSenderColumns(err),
        },
      });
      // A refusal does not pass with time: fail it now, with the reason, instead of retrying five times.
      if (!failure.retry) await this.businessMail.markFailed(outboxId, failure);
      if (userId) {
        await this.writeAudit(userId, row, 'failed', failure.message, payload);
      }
      throw err instanceof Error ? err : new Error(failure.message, { cause: err });
    }
  }

  private async receiptReversed(id: string): Promise<boolean> {
    const receipt = await this.prisma.paymentReceipt.findUnique({ where: { id }, select: { reversedAt: true } });
    return Boolean(receipt?.reversedAt);
  }

  async scheduleBackgroundRetry(outboxId: string, lastError: string) {
    const before = await this.prisma.documentEmailOutbox.findUnique({ where: { id: outboxId }, select: { status: true } });
    await this.businessMail.scheduleRetry(outboxId, lastError);
    if (before && before.status !== DocumentEmailStatus.FAILED) {
      const row = await this.prisma.documentEmailOutbox.findUnique({ where: { id: outboxId } });
      const payload = row?.payloadJson as unknown as DocumentEmailPayload | PreparedMailPayload | undefined;
      if (row?.status === DocumentEmailStatus.FAILED && row.sentById && row.entityId && payload && payload.kind !== 'prepared') {
        await this.writeAudit(row.sentById, row, 'failed', lastError, payload);
      }
    }
  }

  private async renderPdfForPayload(payload: DocumentEmailPayload, entityId: string) {
    switch (payload.kind) {
      case 'purchase-order':
        return this.documentPdf.renderPurchaseOrderPdfByIdWithRetry(
          entityId,
          PDF_IMMEDIATE_RETRIES,
          PDF_RETRY_DELAY_MS,
        );
      case 'invoice':
        return this.documentPdf.renderInvoicePdfByIdWithRetry(
          entityId,
          PDF_IMMEDIATE_RETRIES,
          PDF_RETRY_DELAY_MS,
        );
      case 'payment':
        return this.documentPdf.renderPaymentReceiptPdfByIdWithRetry(
          entityId,
          PDF_IMMEDIATE_RETRIES,
          PDF_RETRY_DELAY_MS,
        );
      case 'sales-order':
        return this.documentPdf.renderSalesOrderPdfByIdWithRetry(
          entityId,
          PDF_IMMEDIATE_RETRIES,
          PDF_RETRY_DELAY_MS,
        );
      case 'supplier-bill':
        return this.documentPdf.renderSupplierBillPdfByIdWithRetry(
          entityId,
          PDF_IMMEDIATE_RETRIES,
          PDF_RETRY_DELAY_MS,
        );
      case 'supplier-payment':
        return this.documentPdf.renderSupplierPaymentPdfByIdWithRetry(
          entityId,
          PDF_IMMEDIATE_RETRIES,
          PDF_RETRY_DELAY_MS,
        );
      case 'goods-receipt':
        return this.documentPdf.renderGoodsReceiptPdfByIdWithRetry(
          entityId,
          PDF_IMMEDIATE_RETRIES,
          PDF_RETRY_DELAY_MS,
        );
      case 'sales-quotation':
        return this.documentPdf.renderSalesQuotationPdfByIdWithRetry(
          entityId,
          PDF_IMMEDIATE_RETRIES,
          PDF_RETRY_DELAY_MS,
        );
      case 'goods-return':
        return this.documentPdf.renderGoodsReturnPdfByIdWithRetry(
          entityId,
          PDF_IMMEDIATE_RETRIES,
          PDF_RETRY_DELAY_MS,
        );
      default:
        throw new BadRequestException(`Unsupported email payload kind: ${(payload as { kind?: string }).kind}`);
    }
  }

  private async loadReturnImageAttachments(entityId: string) {
    const images = await this.prisma.supplierReturnImage.findMany({
      where: { returnId: entityId },
      orderBy: { createdAt: 'asc' },
    });
    const attachments: Array<{ filename: string; content: Buffer; contentType?: string }> = [];
    for (const image of images) {
      attachments.push({
        filename: image.originalFilename,
        content: await this.returnImages.read(image.filePath),
        contentType: image.mimeType,
      });
    }
    return attachments;
  }

  private async sendMailForPayload(
    payload: DocumentEmailPayload,
    companyId: string,
    to: string,
    pdfBuffer: Buffer,
    pdfFilename: string,
    extraAttachments: Array<{ filename: string; content: Buffer; contentType?: string }> = [],
  ) {
    const attachments = [{ filename: pdfFilename, content: pdfBuffer }, ...extraAttachments];
    // The outbox row is this mail's log: the mail service writes no system row for it.
    const log = { outboxLogged: true } as const;
    switch (payload.kind) {
      case 'purchase-order':
        return this.mail.sendPurchaseOrderToSupplier({
          companyId,
          to,
          content: payload.content,
          attachments,
          overrides: payload.overrides,
          log,
        });
      case 'invoice':
        return this.mail.sendInvoiceCreated({
          companyId,
          to,
          content: payload.content,
          attachments,
          overrides: payload.overrides,
          log,
        });
      case 'payment':
        return this.mail.sendPaymentReceived({
          companyId,
          to,
          content: payload.content,
          attachments,
          overrides: payload.overrides,
          log,
        });
      case 'sales-order':
        return this.mail.sendSalesOrderToCustomer({
          companyId,
          to,
          content: payload.content,
          attachments,
          overrides: payload.overrides,
          log,
        });
      case 'supplier-bill':
        return this.mail.sendSupplierBillIssued({
          companyId,
          to,
          content: payload.content,
          attachments,
          overrides: payload.overrides,
          log,
        });
      case 'supplier-payment':
        return this.mail.sendSupplierPaymentRecorded({
          companyId,
          to,
          content: payload.content,
          attachments,
          overrides: payload.overrides,
          log,
        });
      case 'goods-receipt':
        return this.mail.sendGoodsReceiptToSupplier({
          companyId,
          to,
          content: payload.content,
          attachments,
          overrides: payload.overrides,
          log,
        });
      case 'sales-quotation':
        return this.mail.sendSalesQuotationToCustomer({
          companyId,
          to,
          content: payload.content,
          attachments,
          overrides: payload.overrides,
          log,
        });
      case 'goods-return':
        return this.mail.sendSupplierReturnNotice({
          companyId,
          to,
          cc: payload.cc,
          content: payload.content,
          attachments,
          overrides: payload.overrides,
          log,
        });
      default:
        throw new BadRequestException(`Unsupported email payload kind: ${(payload as { kind?: string }).kind}`);
    }
  }

  private async writeAudit(
    userId: string,
    row: {
      companyId: string;
      entityType: string;
      entityId: string | null;
      documentNumber: string;
      recipient: string;
      trigger: DocumentEmailTrigger;
      templateId: string;
    },
    outcome: 'sent' | 'failed',
    errorMessage?: string,
    payload?: DocumentEmailPayload,
    attachmentFilename?: string,
  ) {
    // Mail that is not about one document has no document to note it on.
    if (!row.entityId) return;
    const auditEntity =
      DOCUMENT_KIND_TO_AUDIT_ENTITY[row.entityType] ?? row.entityType.toUpperCase();
    const triggerLabel = row.trigger.toLowerCase();
    // The outbox row carries any copies the sender added; the audit names them, as a copy goes to someone the party's record may not list.
    const { cc, bcc } = row as { cc?: string[]; bcc?: string[] };
    const verb = outcome === 'sent' ? 'emailed' : 'email failed';
    const message =
      outcome === 'sent'
        ? `${row.documentNumber} ${verb} to ${row.recipient}${row.trigger === DocumentEmailTrigger.RESEND ? ' (resent manually)' : ''}`
        : `${row.documentNumber} ${verb}: ${errorMessage ?? 'unknown error'}`;

    await this.audit.log({
      companyId: row.companyId,
      userId,
      action: AuditAction.POST,
      entityType: auditEntity,
      entityId: row.entityId,
      newValues: {
        message,
        documentNumber: row.documentNumber,
        recipient: row.recipient,
        trigger: triggerLabel,
        cc: cc?.length ? cc : undefined,
        bcc: bcc?.length ? bcc : undefined,
        templateId: row.templateId,
        attachmentFilename: attachmentFilename ?? null,
        status: outcome,
        error: errorMessage ?? null,
        ...auditRequestMetadata(),
        poNumber: payload?.kind === 'purchase-order' ? payload.content.poNumber : undefined,
        invoiceNumber: payload?.kind === 'invoice' ? payload.content.invoiceNumber : undefined,
        receiptNumber: payload?.kind === 'payment' ? payload.content.receiptNumber : undefined,
        soNumber: payload?.kind === 'sales-order' ? payload.content.soNumber : undefined,
        billNumber:
          payload?.kind === 'supplier-bill'
            ? payload.content.billNumber
            : payload?.kind === 'supplier-payment'
              ? payload.content.billNumber
              : undefined,
        paymentNumber:
          payload?.kind === 'supplier-payment' ? payload.content.paymentNumber : undefined,
        grNumber: payload?.kind === 'goods-receipt' ? payload.content.grNumber : undefined,
        quoteNumber: payload?.kind === 'sales-quotation' ? payload.content.quoteNumber : undefined,
        returnNumber: payload?.kind === 'goods-return' ? payload.content.returnNumber : undefined,
      },
    });
  }

  private serializeHistoryRow(row: {
    id: string;
    entityType: string;
    entityId: string | null;
    documentNumber: string;
    templateId: string;
    recipient: string;
    attachmentFilename: string | null;
    status: DocumentEmailStatus;
    trigger: DocumentEmailTrigger;
    attempts: number;
    retryCount: number;
    lastError: string | null;
    failureCode: string | null;
    senderMode: string | null;
    nextRetryAt: Date | null;
    sentAt: Date | null;
    createdAt: Date;
  }): DocumentEmailHistoryRow {
    return {
      id: row.id,
      entityType: row.entityType,
      entityId: row.entityId,
      documentNumber: row.documentNumber,
      templateId: row.templateId,
      recipient: row.recipient,
      attachmentFilename: row.attachmentFilename,
      status: row.status,
      trigger: row.trigger,
      attempts: row.attempts,
      retryCount: row.retryCount,
      lastError: row.lastError,
      failureCode: row.failureCode,
      sentVia: (row.senderMode as SentVia | null) ?? null,
      nextRetryAt: row.nextRetryAt?.toISOString() ?? null,
      sentAt: row.sentAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}

