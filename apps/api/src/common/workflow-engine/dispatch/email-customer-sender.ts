import { Injectable, Logger } from '@nestjs/common';
import { MailService } from '@/common/mail/mail.service';
import { EmailSenderService } from '@/modules/email-senders/email-sender.service';
import {
  CustomerMessageSender,
  CustomerSendRequest,
  CustomerSendResult,
} from './customer-message-sender';
import { dunningEmail } from '../../mail/transactional-email.templates';

/**
 * Real Email transport for customer dunning (Plan §2/§11 adapters). Sends as the business
 * (its Softdigit address, its own verified mail server, or "<Business> via SoftdigitIMS" when it
 * has neither: the same path business documents use), via
 * {@link EmailSenderService}.resolveBusinessSender + {@link MailService}.sendWithSender.
 *
 * Only invoked when the tenant's `channel-routing` flag is on (the dispatch
 * pipeline gates it). Degrades to `sent:false` (→ ledger-only) — never throws —
 * when the channel isn't Email, no address is on file, or the workspace may not send (its mail
 * is paused, its own mail server is set up but broken, its daily limit is reached). Unlike WhatsApp, email needs no template
 * pre-approval, so plain business content is fine.
 */
@Injectable()
export class EmailCustomerSender implements CustomerMessageSender {
  private readonly logger = new Logger(EmailCustomerSender.name);

  constructor(
    private readonly senders: EmailSenderService,
    private readonly mail: MailService,
  ) {}

  async send(request: CustomerSendRequest): Promise<CustomerSendResult> {
    if (request.channel !== 'EMAIL') {
      return { sent: false, providerMessageId: null, detail: `email sender: ${request.channel} not bound (ledger-only)` };
    }
    if (!request.address) {
      return { sent: false, providerMessageId: null, detail: 'email sender: no opted-in email address on file' };
    }

    // A workspace that may not send degrades to ledger-only.
    let sender;
    try {
      sender = await this.senders.resolveBusinessSender(request.companyId);
    } catch (err) {
      return { sent: false, providerMessageId: null, detail: `email sender: ${(err as Error).message}` };
    }

    const businessName = sender.fromName;
    const { subject, text, html } = this.renderDunning(request, businessName);
    try {
      // From the platform address this is logged as the workspace's mail (template dunning); no outbox row records it.
      const result = await this.mail.sendWithSender(sender, {
        to: request.address,
        subject,
        text,
        html,
        fromName: businessName,
      }, { template: 'dunning' });
      const from = sender.mode === 'platform_relay' ? 'the SoftdigitIMS address' : sender.fromEmail;
      return { sent: true, providerMessageId: result.messageId || null, detail: `email sent from ${from}` };
    } catch (err) {
      const message = (err as Error).message;
      this.logger.warn(`Email send failed for customer ${request.customerId}: ${message}`);
      return { sent: false, providerMessageId: null, detail: `email send failed: ${message}` };
    }
  }

  /** Tone-aware dunning copy, sent as the business. */
  private renderDunning(request: CustomerSendRequest, companyName: string): { subject: string; text: string; html: string } {
    return dunningEmail({
      subjectPrefix: this.subjectPrefix(request.tone),
      leadLine: this.leadLine(request.tone),
      invoiceNumber: request.invoiceNumber,
      balanceDue: `₹${request.balanceDue.toLocaleString('en-IN')}`,
      companyName,
    });
  }

  private subjectPrefix(tone: string): string {
    switch (tone) {
      case 'final':
        return 'Final payment notice';
      case 'firm':
        return 'Payment reminder';
      case 'escalation':
        return 'Overdue payment — action required';
      default:
        return 'Payment reminder';
    }
  }

  private leadLine(tone: string): string {
    switch (tone) {
      case 'friendly':
        return 'Just a friendly reminder about your upcoming payment.';
      case 'final':
        return 'This is a final notice regarding your overdue invoice.';
      case 'escalation':
        return 'Your invoice is significantly overdue and requires immediate attention.';
      default:
        return 'A gentle reminder about your outstanding invoice.';
    }
  }
}
