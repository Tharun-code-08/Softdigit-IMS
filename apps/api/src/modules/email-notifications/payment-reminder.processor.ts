import { Processor, WorkerHost } from '@nestjs/bullmq';
import { BadRequestException, HttpException, Logger } from '@nestjs/common';
import { DocumentEmailTrigger, InvoiceStatus } from '@prisma/client';
import { Job } from 'bullmq';
import { MailService } from '../../common/mail/mail.service';
import {
  paymentOverdueHtml,
  paymentOverdueSubject,
  paymentOverdueText,
  paymentReminderHtml,
  paymentReminderSubject,
  paymentReminderText,
} from '../../common/mail/transactional-email.templates';
import { DocumentPdfService } from '../../common/pdf/document-pdf.service';
import { PrismaService } from '../../prisma/prisma.service';
import { BusinessMailService } from '../business-mail/business-mail.service';
import { EmailNotificationsService } from './email-notifications.service';
import type { EmailNotificationsConfig } from './email-notifications.constants';
import { PAYMENT_REMINDER_QUEUE } from './payment-reminder.constants';
import { TenantContext } from '../../common/tenant/tenant-context';
import { invoiceOpenBalance } from '../../common/utils/invoice-balance';

/** Invoices read from the database at a time; every page is handled before the next is read. */
export const REMINDER_PAGE_SIZE = 200;

@Processor(PAYMENT_REMINDER_QUEUE)
export class PaymentReminderProcessor extends WorkerHost {
  private readonly logger = new Logger(PaymentReminderProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly emailNotifications: EmailNotificationsService,
    private readonly documentPdf: DocumentPdfService,
    private readonly businessMail: BusinessMailService,
  ) {
    super();
  }

  /**
   * Background job with no request: system access is explicit rather than the
   * implicit no-context fallback (#239).
   */
  process(_job: Job) {
    return TenantContext.runWithSystemAccess(() => this.handle(_job));
  }

  private async handle(_job: Job) {
    void _job;
    // No check for platform mail here: a workspace that sends from its own mail server needs none.
    // A workspace that may not send (no provider, paused, daily limit) is skipped below, once.
    // Each company (or shop) has its own reminder settings, so scan every
    // lead time in use and check the invoice's own settings below.
    const daysBefore = await this.emailNotifications.reminderDaysInUse();
    const daysAfter = await this.emailNotifications.overdueDaysInUse();
    if (daysBefore.length === 0 && daysAfter.length === 0) return { sent: 0, skipped: 'Reminders disabled' };
    // Before the due date, and (for workspaces that turned it on) on chosen days after it.
    const schedule = [...daysBefore.map((days) => ({ days, overdue: false })), ...daysAfter.map((days) => ({ days, overdue: true }))];
    const configByShop = new Map<string, EmailNotificationsConfig>();

    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    // Workspaces that may not send today: found once, then their other invoices are skipped without work.
    const blockedCompanies = new Set<string>();

    for (const { days: daysUntilDue, overdue } of schedule) {
      const targetDue = new Date(today);
      targetDue.setUTCDate(targetDue.getUTCDate() + (overdue ? -daysUntilDue : daysUntilDue));

      let cursor: string | undefined;
      for (;;) {
        // Paged by id, so every invoice due that day is reached however many there are across all workspaces.
        const invoices = await this.prisma.invoiceHeader.findMany({
          where: {
            status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID] },
            dueDate: targetDue,
            customer: { email: { not: '' } },
            ...(cursor ? { id: { gt: cursor } } : {}),
          },
          include: {
            customer: { select: { customerName: true, email: true } },
            shop: { select: { shopName: true, companyId: true, company: { select: { companyName: true } } } },
          },
          orderBy: { id: 'asc' },
          take: REMINDER_PAGE_SIZE,
        });
        if (invoices.length === 0) break;
        cursor = invoices[invoices.length - 1].id;

        for (const invoice of invoices) {
          try {
            const recipient = invoice.customer.email?.trim();
            if (!recipient) continue;
            if (invoice.shop?.companyId && blockedCompanies.has(invoice.shop.companyId)) {
              skipped += 1;
              continue;
            }

            let config = configByShop.get(invoice.shopId);
            if (!config) {
              config = await this.emailNotifications.resolveConfigForShop(invoice.shopId);
              configByShop.set(invoice.shopId, config);
            }
            const wanted = overdue ? (config.reminders.paymentReminderDaysAfter ?? []) : config.reminders.paymentReminderDaysBefore;
            if (!config.reminders.paymentReminderEnabled || !wanted.includes(daysUntilDue)) {
              continue;
            }

            const templateKey = overdue ? `payment_overdue_${daysUntilDue}` : `payment_reminder_${daysUntilDue}`;
            const alreadySent = await this.emailNotifications.hasDeliveryLog({
              templateId: templateKey,
              entityType: 'invoice',
              entityId: invoice.id,
              recipient,
            });
            if (alreadySent) continue;

            const balance = Number(invoiceOpenBalance(invoice));
            if (balance <= 0) continue;

            const formatMoney = (value: number) =>
              new Intl.NumberFormat('en-IN', {
                style: 'currency',
                currency: 'INR',
                maximumFractionDigits: 2,
              }).format(value);

            const content = {
              customerName: invoice.customer.customerName,
              invoiceNumber: invoice.invoiceNumber,
              dueDate: invoice.dueDate
                ? invoice.dueDate.toLocaleDateString('en-GB', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })
                : '',
              daysUntilDue: String(daysUntilDue),
              daysOverdue: String(daysUntilDue),
              balanceDue: formatMoney(balance),
              companyName: invoice.shop?.company?.companyName ?? 'Softdigit Consulting',
            };

            const prepared = this.emailNotifications.prepareTemplate(
              config,
              overdue ? 'payment_overdue_reminder' : 'payment_reminder',
              overdue
                ? { subject: paymentOverdueSubject(content), text: paymentOverdueText(content), html: paymentOverdueHtml(content) }
                : { subject: paymentReminderSubject(content), text: paymentReminderText(content), html: paymentReminderHtml(content) },
              {
                customer_name: content.customerName,
                invoice_number: content.invoiceNumber,
                due_date: content.dueDate,
                days_until_due: content.daysUntilDue,
                days_overdue: content.daysOverdue,
                balance_due: content.balanceDue,
                company_name: content.companyName,
              },
            );

            if (!prepared.enabled) continue;

            if (!invoice.shop?.companyId) continue;

            let attachments: Array<{ filename: string; content: Buffer }> | undefined;
            try {
              const pdf = await this.documentPdf.renderInvoicePdfById(invoice.id);
              attachments = [{ filename: pdf.filename, content: pdf.buffer }];
            } catch (err) {
              this.logger.warn(
                `Payment reminder skipped PDF for invoice ${invoice.invoiceNumber}: ${(err as Error).message}`,
              );
              continue;
            }

            const outcome = await this.businessMail.deliver({
              companyId: invoice.shop.companyId,
              shopId: invoice.shopId,
              entityType: 'invoice-reminder',
              entityId: invoice.id,
              documentNumber: invoice.invoiceNumber,
              templateId: templateKey,
              trigger: DocumentEmailTrigger.AUTO,
              // Written to the dedupe log the next run checks, and once a day per invoice, reminder and address.
              dedupe: { entityType: 'invoice', entityId: invoice.id },
              idempotencyKey: `${templateKey}:${invoice.id}:${recipient.toLowerCase()}:${today.toISOString().slice(0, 10)}`,
              message: {
                to: recipient,
                subject: prepared.subject,
                text: prepared.text,
                html: prepared.html,
                cc: prepared.cc,
                bcc: prepared.bcc,
                fromName: content.companyName,
                attachments,
              },
            });
            if (outcome.sent || outcome.queued) {
              sent += 1;
            } else if (outcome.failureCode === 'NO_SENDER' || outcome.failureCode === 'PAUSED' || outcome.failureCode === 'CAP_REACHED') {
              // "May not send" holds for the whole workspace: say it once.
              blockedCompanies.add(invoice.shop.companyId);
              skipped += 1;
              this.logger.warn(`Payment reminders paused for company ${invoice.shop.companyId} today: ${outcome.error}`);
            } else if (outcome.failureCode === 'SUPPRESSED') {
              skipped += 1;
            } else {
              failed += 1;
              this.logger.error(`Payment reminder for invoice ${invoice.invoiceNumber} failed: ${outcome.error}`);
            }
          } catch (err) {
            const companyId = invoice.shop?.companyId;
            // "May not send" (no provider, paused, daily limit) holds for the whole workspace: say it once.
            if (companyId && (err instanceof BadRequestException || err instanceof HttpException)) {
              blockedCompanies.add(companyId);
              skipped += 1;
              this.logger.warn(`Payment reminders paused for company ${companyId} today: ${(err as Error).message}`);
              continue;
            }
            // One failing invoice must not stop the reminders for the rest.
            failed += 1;
            this.logger.error(`Payment reminder for invoice ${invoice.invoiceNumber} failed: ${(err as Error).message}`);
          }
        }
        if (invoices.length < REMINDER_PAGE_SIZE) break;
      }
    }

    if (failed > 0 || skipped > 0) this.logger.warn(`Payment reminders: ${sent} sent, ${failed} failed, ${skipped} skipped`);
    return { sent, failed, skipped };
  }
}
