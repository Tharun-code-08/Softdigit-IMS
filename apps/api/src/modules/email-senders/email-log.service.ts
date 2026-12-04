import { BadRequestException, Injectable } from '@nestjs/common';
import { DocumentEmailStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { MailService } from '../../common/mail/mail.service';
import { assertPublicSmtpTarget } from '../../common/utils/public-host';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailSenderService } from './email-sender.service';
import { escapeHtml } from '../../common/mail/escape-html';

export const EMAIL_LOG_LIMIT = 100;
export const EMAIL_TEST_TEMPLATE = 'email-test';

/**
 * Admin -> Email log (B1.5): what the company's mail did. Document emails come from
 * the outbox (status, attempts, last error); notification mails from the delivery log.
 * Both are filtered by company explicitly, on top of row-level security.
 */
@Injectable()
export class EmailLogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly senders: EmailSenderService,
    private readonly mail: MailService,
  ) {}

  private companyId(user: RequestUser): string {
    if (!user.companyId) throw new BadRequestException('Company context is required');
    return user.companyId;
  }

  async list(user: RequestUser, filter: { status?: DocumentEmailStatus; search?: string } = {}) {
    const companyId = this.companyId(user);
    const term = filter.search?.trim();
    const [documents, notifications, failedCount] = await Promise.all([
      this.prisma.documentEmailOutbox.findMany({
        where: {
          companyId,
          ...(filter.status ? { status: filter.status } : {}),
          ...(term
            ? { OR: [{ recipient: { contains: term, mode: 'insensitive' } }, { documentNumber: { contains: term, mode: 'insensitive' } }] }
            : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: EMAIL_LOG_LIMIT,
        select: {
          id: true,
          entityType: true,
          entityId: true,
          documentNumber: true,
          recipient: true,
          status: true,
          trigger: true,
          attempts: true,
          lastError: true,
          nextRetryAt: true,
          sentAt: true,
          createdAt: true,
        },
      }),
      this.prisma.emailDeliveryLog.findMany({
        where: { companyId, ...(term ? { recipient: { contains: term, mode: 'insensitive' } } : {}) },
        orderBy: { sentAt: 'desc' },
        take: EMAIL_LOG_LIMIT,
        select: { id: true, templateId: true, entityType: true, entityId: true, recipient: true, sentAt: true, openCount: true, clickCount: true },
      }),
      this.prisma.documentEmailOutbox.count({ where: { companyId, status: DocumentEmailStatus.FAILED } }),
    ]);
    return { documents, notifications, failedCount, limit: EMAIL_LOG_LIMIT };
  }

  /**
   * Sends a test email from the company's primary sender to the signed-in admin, and
   * records it in the log, so the go-live check "test email delivered" has evidence.
   */
  async sendTest(user: RequestUser) {
    const companyId = this.companyId(user);
    const to = user.email?.trim();
    if (!to) throw new BadRequestException('Your account has no email address to send the test to.');
    const sender = await this.senders.resolveTenantSender(companyId);
    if (sender.mode === 'tenant_smtp') await assertPublicSmtpTarget(sender.smtp.host, sender.smtp.port);
    const sentAt = new Date();
    try {
      await this.mail.sendWithSender(sender, {
        to,
        subject: 'SoftdigitIMS test email',
        text: `This test email was sent from ${sender.fromEmail} at ${sentAt.toISOString()}. Your company's email is working.`,
        html: `<p>This test email was sent from <strong>${escapeHtml(sender.fromEmail)}</strong> at ${sentAt.toISOString()}.</p><p>Your company's email is working.</p>`,
        fromName: sender.fromName,
      });
    } catch (err) {
      throw new BadRequestException(`The test email could not be sent: ${err instanceof Error ? err.message : 'mail server error'}`);
    }
    await this.prisma.emailDeliveryLog.create({
      data: { companyId, templateId: EMAIL_TEST_TEMPLATE, entityType: 'EMAIL_TEST', entityId: randomUUID(), recipient: to, sentAt },
    });
    return { ok: true, to, from: sender.fromEmail, sentAt };
  }
}
