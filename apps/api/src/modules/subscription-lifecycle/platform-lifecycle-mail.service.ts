import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EmailPreferencesService } from '../email-preferences/email-preferences.service';
import { ConfigService } from '@nestjs/config';
import { LifecycleCampaignStatus, Prisma } from '@prisma/client';
import {
  renderPaymentReceipt,
  type PaymentReceiptContext,
} from '../../common/mail/platform/payment-receipt.template';
import {
  trialWelcomeHtml,
  trialWelcomeSubject,
  trialWelcomeText,
} from '../../common/mail/platform/trial-welcome.template';
import { MailService } from '../../common/mail/mail.service';
import { resolvePublicWebOrigin } from '../../common/mail/portal-url';
import { getTrialDays } from '../../common/plans/plan-config';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { billingContactEmail } from '../billing/billing-details';
import { renderLifecycleCampaign } from './lifecycle-campaign-render';
import { LIFECYCLE_CAMPAIGN_MAP, isBillingCampaign } from './lifecycle-rules.constants';
import { marketingUnsubscribeUrl } from './subscription-lifecycle.constants';
import { PrismaService } from '../../prisma/prisma.service';

/** Campaigns that repeat every billing period get a per-month dedupe key. */
function recurringCycle(campaignKey: string): string | undefined {
  const key = campaignKey.replace(/^platform_/, '');
  if (key.startsWith('renewal_') || key === 'paid_monthly_update' || key === 'paid_ended' || key.startsWith('data_deletion_warning_') || key.startsWith('dunning_')) {
    return new Date().toISOString().slice(0, 7);
  }
  return undefined;
}

@Injectable()
export class PlatformLifecycleMailService {
  private readonly logger = new Logger(PlatformLifecycleMailService.name);

  constructor(
    private readonly mail: MailService,
    private readonly emailNotifications: EmailNotificationsService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    @Optional() @Inject(EmailPreferencesService) private readonly preferences: EmailPreferencesService | null = null,
  ) {}

  private webBase(): string {
    return resolvePublicWebOrigin(this.config);
  }

  /** The workspace's billing contact (lower case), or null. A failed lookup never blocks the owner's mail. */
  async billingContact(companyId: string): Promise<string | null> {
    try {
      const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { billingDetails: true } });
      return billingContactEmail(company?.billingDetails);
    } catch {
      return null;
    }
  }

  async sendCampaignEmail(args: {
    companyId: string;
    companyName: string;
    recipient: string;
    campaignKey: string;
    marketingOptOut?: boolean;
    /** Period the email belongs to, for campaigns that repeat (e.g. a payment id). */
    cycleKey?: string;
    context?: Record<string, string | number | undefined>;
  }): Promise<{ sent: boolean; reason?: string }> {
    const campaign = LIFECYCLE_CAMPAIGN_MAP.get(args.campaignKey);
    if (!campaign) return { sent: false, reason: 'Unknown campaign' };

    if (campaign.marketing && args.marketingOptOut) {
      await this.markEnrollment(args.companyId, args.campaignKey, LifecycleCampaignStatus.SKIPPED);
      return { sent: false, reason: 'Marketing opt-out' };
    }

    if (!this.mail.isConfigured()) {
      return { sent: false, reason: 'SMTP not configured' };
    }

    const templateId = args.campaignKey.startsWith('platform_')
      ? args.campaignKey
      : `platform_${args.campaignKey}`;

    // Recurring campaigns are de-duplicated per cycle, one-off ones per company.
    const cycle = args.cycleKey ?? recurringCycle(args.campaignKey);
    const dedupeEntityId = cycle ? `${args.companyId}:${cycle}` : args.companyId;

    // Billing mail is copied to the workspace's billing contact, each address de-duplicated on its own.
    const recipients = [args.recipient];
    if (isBillingCampaign(campaign)) {
      const billing = await this.billingContact(args.companyId);
      if (billing && billing !== args.recipient.trim().toLowerCase()) recipients.push(billing);
    }
    const pending: string[] = [];
    for (const to of recipients) {
      const alreadySent = await this.emailNotifications.hasDeliveryLog({
        templateId,
        entityType: 'company',
        entityId: dedupeEntityId,
        recipient: to,
      });
      if (!alreadySent) pending.push(to);
    }
    if (pending.length === 0) return { sent: false, reason: 'Already sent' };

    const baseUrl = this.webBase();
    const loginUrl = `${baseUrl}/login`;
    const upgradeUrl = `${baseUrl}${campaign.ctaPath ?? '/upgrade'}`;

    // Product tips go only to people who want them (email plan slice 7), with a signed
    // one-click unsubscribe link and the List-Unsubscribe headers mail providers show.
    let unsubscribeUrl = marketingUnsubscribeUrl(baseUrl, args.companyId);
    let headers: Record<string, string> | undefined;
    if (campaign.marketing && this.preferences) {
      const tips = await this.preferences.tipsFor(args.recipient);
      if (!tips.wants) {
        await this.markEnrollment(args.companyId, args.campaignKey, LifecycleCampaignStatus.SKIPPED);
        return { sent: false, reason: 'Product tips off' };
      }
      if (tips.unsubscribePageUrl) unsubscribeUrl = tips.unsubscribePageUrl;
      if (tips.oneClickUrl) {
        headers = { 'List-Unsubscribe': `<${tips.oneClickUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
      }
    }

    let message: { subject: string; text: string; html: string } = renderLifecycleCampaign(campaign, {
      companyName: args.companyName,
      ctaUrl: upgradeUrl,
      unsubscribeUrl,
      context: args.context,
    });
    if (campaign.key === 'platform_trial_welcome') {
      const welcome = {
        companyName: args.companyName,
        trialDays: Number(args.context?.trialDays) || getTrialDays(),
        trialEndsAt: args.context?.trialEndsAt?.toString() ?? '',
        loginUrl,
        upgradeUrl,
      };
      message = { subject: trialWelcomeSubject(welcome), text: trialWelcomeText(welcome), html: trialWelcomeHtml(welcome) };
    }

    for (const to of pending) {
      try {
        await this.mail.sendPlatformMail({ template: 'lifecycle_campaign', to, ...message, headers: to === args.recipient ? headers : undefined });
      } catch (err) {
        // The owner's mail is the one that counts. A failed copy to the billing contact is logged and left.
        if (to === args.recipient) throw err;
        this.logger.warn(`Billing copy of ${args.campaignKey} for company ${args.companyId} was not sent: ${(err as Error).message}`);
        continue;
      }
      await this.emailNotifications.logDelivery({
        templateId,
        entityType: 'company',
        entityId: dedupeEntityId,
        recipient: to,
        companyId: args.companyId,
      });
    }

    await this.markEnrollment(args.companyId, args.campaignKey, LifecycleCampaignStatus.SENT);
    this.logger.log(`Sent ${args.campaignKey} to ${pending.length} recipient(s) (company ${args.companyId})`);
    return { sent: true };
  }

  /**
   * Receipt for one subscription payment, with its invoice attached (email plan slice 5). Sent once
   * per payment: the browser's verify call, the in-app upgrade and Razorpay's webhook can each
   * report the same payment, so the first caller claims it.
   */
  async sendPaymentReceipt(args: {
    companyId: string;
    recipient: string;
    /** The subscription payment row id; without one the receipt is keyed on the invoice number. */
    paymentId?: string;
    receipt: Omit<PaymentReceiptContext, 'billingUrl'>;
    invoicePdf?: Buffer;
  }): Promise<{ sent: boolean; reason?: string }> {
    if (!this.mail.isConfigured()) return { sent: false, reason: 'SMTP not configured' };
    const ref = args.paymentId ?? args.receipt.invoiceNumber;
    if (!ref) return { sent: false, reason: 'No payment reference' };

    const claimKey = `mail:payment-receipt:${ref}`;
    try {
      await this.prisma.idempotencyKey.create({
        data: { key: claimKey, scope: 'billing-mail', result: { companyId: args.companyId } },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return { sent: false, reason: 'Already sent' };
      }
      throw err;
    }

    const rendered = renderPaymentReceipt({ ...args.receipt, billingUrl: `${this.webBase()}/upgrade` });
    const message = {
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      attachments: args.invoicePdf
        ? [
            {
              filename: args.receipt.invoiceNumber ? `${args.receipt.invoiceNumber}.pdf` : 'subscription-invoice.pdf',
              content: args.invoicePdf,
              contentType: 'application/pdf',
            },
          ]
        : undefined,
    };
    try {
      await this.mail.sendPlatformMail({ template: 'subscription_receipt', to: args.recipient, ...message });
    } catch (err) {
      // Free the claim so a later report of the same payment can try again.
      await this.prisma.idempotencyKey.deleteMany({ where: { key: claimKey } }).catch(() => undefined);
      throw err;
    }

    // The workspace's billing contact gets the same receipt and invoice. Its failure never undoes the owner's.
    const billing = await this.billingContact(args.companyId);
    if (billing && billing !== args.recipient.trim().toLowerCase()) {
      await this.mail.sendPlatformMail({ template: 'subscription_receipt', to: billing, ...message }).catch((err: unknown) => {
        this.logger.warn(`Receipt copy to the billing contact of company ${args.companyId} was not sent: ${(err as Error).message}`);
      });
    }

    await this.emailNotifications.logDelivery({
      templateId: 'platform_payment_receipt',
      entityType: 'subscription_payment',
      entityId: ref,
      recipient: args.recipient,
      companyId: args.companyId,
    });

    if (args.receipt.variant === 'first') {
      await this.markEnrollment(args.companyId, 'platform_subscription_welcome', LifecycleCampaignStatus.SENT);
    }
    return { sent: true };
  }

  private async markEnrollment(
    companyId: string,
    campaignKey: string,
    status: LifecycleCampaignStatus,
    emailDeliveryLogId?: string,
  ) {
    await this.prisma.lifecycleCampaignEnrollment.upsert({
      where: { companyId_campaignKey: { companyId, campaignKey } },
      create: {
        companyId,
        campaignKey,
        status,
        sentAt: status === LifecycleCampaignStatus.SENT ? new Date() : undefined,
        emailDeliveryLogId,
      },
      update: {
        status,
        sentAt: status === LifecycleCampaignStatus.SENT ? new Date() : undefined,
        emailDeliveryLogId,
      },
    });
  }
}
