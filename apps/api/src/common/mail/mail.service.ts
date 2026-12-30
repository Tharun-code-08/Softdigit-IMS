import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { BadRequestException, Inject, Injectable, Logger, OnModuleInit, Optional, forwardRef } from '@nestjs/common';
import { assertPublicSmtpTarget, unresolvedSmtpHost } from '../utils/public-host';
import { EgressBlockedError, resolvePublic } from '../net/safe-egress';
import { ConfigService } from '@nestjs/config';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { EmailSenderService } from '../../modules/email-senders/email-sender.service';
import { NO_VERIFIED_SENDER_MESSAGE, SENDER_SMTP_SEND_MS, SENDER_SMTP_WAITS } from '../../modules/email-senders/email-sender.constants';
import { signSupplierPortalToken, supplierPortalTokenExpiry } from '../crypto/portal-token';
import { sentViaOf } from '../../modules/email-senders/email-sender.constants';
import type { ResolvedBusinessSender, SenderSmtpConfig, SentVia } from '../../modules/email-senders/email-sender.constants';
import { DEFAULT_PLATFORM_FROM, isMailboxAddress } from './platform-sender';
import { EMAIL_BRAND } from './design/brand';
import { isSuppressed } from './email-suppression';
import { hasRealEmail } from '../auth/no-email';
import { MailRefusedError, SuppressedRecipientError, withMailSender, type MailSenderInfo } from './mail-failure';
import type { MailTemplateId } from './mail-body-policy';
import { PrismaService } from '../../prisma/prisma.service';
import { PLATFORM_MAIL_ATTEMPTS, PLATFORM_MAIL_BACKOFF_MS, PLATFORM_MAIL_QUEUE, PLATFORM_MAIL_WAITS } from './platform-mail.constants';
import { recordSystemMessage } from './system-mail-log';
import {
  buildPasswordResetUrl,
  buildSupplierDeleteConfirmUrl,
  buildSupplierPortalSubmitUrl,
} from './portal-url';
import {
  supplierDeletionHtml,
  supplierDeletionSubject,
  supplierDeletionText,
} from './supplier-deletion.template';
import {
  rfqInviteHtml,
  rfqInviteSubject,
  rfqInviteText,
  type RfqInviteEmailContent,
} from './rfq-invite.template';
import {
  salesQuotationHtml,
  salesQuotationSubject,
  salesQuotationText,
  ensureSalesQuotationPortalCta,
  ensureSalesQuotationPortalText,
  type SalesQuotationEmailContent,
} from './sales-quotation.template';
import {
  purchaseOrderHtml,
  purchaseOrderSubject,
  purchaseOrderText,
  type PurchaseOrderEmailContent,
} from './purchase-order-supplier.template';
import {
  returnNoticeHtml,
  returnNoticeSubject,
  returnNoticeText,
  type ReturnNoticeEmailContent,
} from './return-notice.template';
import {
  passwordResetLinkHtml,
  passwordResetLinkSubject,
  passwordResetLinkText,
  type PasswordResetLinkEmailContent,
} from './password-reset-link.template';
import {
  passwordResetOtpHtml,
  passwordResetOtpSubject,
  passwordResetOtpText,
  type PasswordResetOtpEmailContent,
} from './password-reset-otp.template';

/** What sendPlatformMail takes. */
export type PlatformMailArgs = {
  to: string;
  cc?: string | string[];
  bcc?: string | string[];
  subject: string;
  text: string;
  html: string;
  fromName?: string;
  /** Where replies go; MAIL_REPLY_TO (or the sender) when not given. */
  replyTo?: string;
  attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
  /**
   * True for mail that must reach only its recipient: codes, reset links, security notices and
   * backups. The platform's own copy (MAIL_BCC) is never added to it, and its log row has no body.
   */
  sensitive?: boolean;
  /** Extra headers, for example List-Unsubscribe on product tips. */
  headers?: Record<string, string>;
  /** What the mail is, as the provider's delivery events report it (platform when not given). */
  kind?: 'platform' | 'internal';
  /** The workspace the mail is about, for the log (not sent anywhere). */
  companyId?: string | null;
  /** Which mail it is, for the log: decides whether its text is kept (mail-body-policy.ts). Not sent anywhere. */
  template: MailTemplateId;
};

/**
 * How a workspace's mail from the platform address ("<Shop> via SoftdigitIMS") is logged. By default the send writes a
 * row to the system email log, failed and refused attempts included, so a new caller is never missing from it.
 */
export type RelayLogOptions = {
  /**
   * The caller's outbox row already records this send (BusinessMailService and document email only): no system row is
   * written, so nothing is logged twice. mail-call-sites.spec.ts keeps this flag to those files.
   */
  outboxLogged?: true;
  /** Which mail it is, for the system row: decides whether its text is kept (mail-body-policy.ts). */
  template?: MailTemplateId;
};

/** One campaign email to one person (mail plan 3.1). Only the Control Center's campaign sender builds these. */
export type MarketingMailArgs = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** List-Unsubscribe and List-Unsubscribe-Post (RFC 8058), built from the person's signed news link. */
  headers: Record<string, string>;
  campaignId: string;
  recipientId: string;
};

export type RfqInviteRecipient = {
  supplierId: string;
  supplierName: string;
  email: string;
};

export type RfqInviteEmailResult = {
  supplierId: string;
  supplierName: string;
  email: string;
  status: 'sent' | 'failed' | 'skipped';
  error?: string;
  messageId?: string;
  /** Not sent yet: the mail server did not answer and the send is being retried in the background. */
  queued?: boolean;
};

/** The one invitation, as it is handed to whatever sends and logs it. */
export type RfqInviteMail = {
  to: string;
  subject: string;
  text: string;
  html: string;
  cc?: string[];
  bcc?: string[];
  attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
};

export type RfqInviteDeliverySummary = {
  configured: boolean;
  sent: number;
  failed: number;
  skipped: number;
  results: RfqInviteEmailResult[];
};

export { SuppressedRecipientError };

export type EmailDeliveryResult = {
  /** How a business send went out (its own server, its Softdigit address, or the platform address). */
  sentVia?: SentVia;
  messageId: string;
  /** The mail provider's own id for the message (Amazon SES), which its delivery events carry. */
  providerMessageId?: string;
  to: string;
  from: string;
  /** The display name the message went out with. */
  fromName?: string;
  replyTo: string;
  bcc?: string;
};

@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private transporter: Transporter | null = null;
  private transporterKey = '';
  private readonly senderTransports = new Map<string, Transporter>();
  private readonly senderTransportKeys = new Map<string, string>();

  constructor(
    private readonly config: ConfigService,
    @Optional()
    @Inject(forwardRef(() => EmailSenderService))
    private readonly emailSenders: EmailSenderService | null = null,
    @Optional() @Inject(PrismaService) private readonly prisma: PrismaService | null = null,
    @Optional() @InjectQueue(PLATFORM_MAIL_QUEUE) private readonly platformQueue: Queue | null = null,
  ) {}

  onModuleInit(): void {
    if (this.useSesTransport()) {
      void this.getTransporter().catch((err) => this.logger.error(`SES startup check failed: ${(err as Error).message}`));
      return;
    }
    const host = this.smtpHost();
    if (!host) {
      this.logger.warn('SMTP_HOST is not set — RFQ supplier emails will not send');
      return;
    }
    void this.getTransporter().catch((err) => {
      this.logger.error(`SMTP startup check failed: ${(err as Error).message}`);
    });
  }

  /** Prefer ConfigService; fall back to process.env (load-env / dotenv). */
  private env(key: string): string | undefined {
    const fromConfig = this.config.get<string>(key);
    if (fromConfig != null && String(fromConfig).trim() !== '') {
      return String(fromConfig).trim();
    }
    const fromProcess = process.env[key];
    return fromProcess?.trim() || undefined;
  }

  smtpHost(): string | undefined {
    return this.env('SMTP_HOST');
  }

  private useJsonTransport(): boolean {
    return this.env('MAIL_TRANSPORT') === 'json';
  }

  /**
   * MAIL_TRANSPORT=ses: platform mail goes through the Amazon SES API, signed with the server's
   * own AWS role (instance profile), so no SMTP password is stored (email plan slice 7). The
   * region comes from SES_REGION, then AWS_REGION. Workspace mail servers stay SMTP.
   */
  private useSesTransport(): boolean {
    return this.env('MAIL_TRANSPORT') === 'ses';
  }

  isConfigured(): boolean {
    return this.useJsonTransport() || this.useSesTransport() || Boolean(this.smtpHost());
  }

  private smtpUser(): string | undefined {
    return this.env('SMTP_USER');
  }

  /**
   * MAIL_FROM when set. Otherwise the SMTP login when it is a mailbox (Zoho and most mailbox
   * providers require the two to match). An API-style login such as an Amazon SES SMTP
   * username is not an address, so it falls through to the no-reply default.
   */
  private getFromAddress(): string {
    const explicit = this.env('MAIL_FROM');
    const authUser = this.smtpUser();
    const mailbox = isMailboxAddress(authUser) ? authUser : undefined;
    const host = this.smtpHost();
    if (explicit && mailbox && host && this.isZohoHost(host) && explicit.toLowerCase() !== mailbox.toLowerCase()) {
      this.logger.warn(
        `MAIL_FROM (${explicit}) differs from SMTP_USER (${mailbox}). For Zoho, both must be the same mailbox.`,
      );
    }
    return explicit || mailbox || DEFAULT_PLATFORM_FROM;
  }

  private isZohoHost(host: string): boolean {
    return /zoho\.(com|in|eu)/i.test(host);
  }

  private getReplyToAddress(): string {
    return this.env('MAIL_REPLY_TO') || this.getFromAddress();
  }

  private getBccAddress(): string | undefined {
    return this.env('MAIL_BCC');
  }

  private smtpSettingsKey(settings: {
    host: string;
    port: number;
    secure: boolean;
    user?: string;
    pass?: string;
  }): string {
    return [settings.host, settings.port, settings.secure, settings.user, settings.pass].join('|');
  }

  private async getSenderTransport(senderId: string, smtp: SenderSmtpConfig): Promise<Transporter> {
    let address: string;
    try {
      address = (await resolvePublic(smtp.host, undefined, 'SMTP'))[0].address;
    } catch (err) {
      // With a cause the look-up itself failed; without one it led to an address that is not public.
      throw err instanceof EgressBlockedError && !err.cause ? new BadRequestException('SMTP host must be a public mail server') : unresolvedSmtpHost((err as Error).cause);
    }
    const key = this.smtpSettingsKey({
      host: `${smtp.host}@${address}`,
      port: smtp.port,
      secure: smtp.secure,
      user: smtp.user,
      pass: smtp.password,
    });
    const cachedKey = this.senderTransportKeys.get(senderId);
    const cached = this.senderTransports.get(senderId);
    if (cached && cachedKey === key) {
      return cached;
    }

    // Connect to the address that was checked, not the name: nodemailer would resolve the
    // name again itself, and a rebinding DNS answer could then point it at an internal host.
    // The certificate is still checked against the name (servername).
    const transport = nodemailer.createTransport({
      host: address,
      port: smtp.port,
      secure: smtp.secure,
      // Tenant credentials never cross the network in plain text: STARTTLS whenever the port is not implicit TLS.
      requireTLS: !smtp.secure,
      auth: { user: smtp.user, pass: smtp.password },
      tls: { minVersion: 'TLSv1.2', servername: smtp.host },
      ...SENDER_SMTP_WAITS,
      greetingTimeout: SENDER_SMTP_WAITS.connectionTimeout,
    });
    this.senderTransports.set(senderId, transport);
    this.senderTransportKeys.set(senderId, key);
    return transport;
  }

  private async getTransporter(): Promise<Transporter> {
    if (this.useJsonTransport()) {
      const cached = this.senderTransports.get('json');
      if (cached) return cached;
      const t = nodemailer.createTransport({ jsonTransport: true });
      this.senderTransports.set('json', t);
      return t;
    }

    if (this.useSesTransport()) {
      const cached = this.senderTransports.get('ses');
      if (cached) return cached;
      const region = this.env('SES_REGION') || this.env('AWS_REGION') || this.env('AWS_DEFAULT_REGION');
      if (!region) throw new Error('MAIL_TRANSPORT=ses needs SES_REGION (or AWS_REGION).');
      // The client tries a send that waited too long twice more by itself, and then fails.
      const sesClient = new SESv2Client({ region, requestHandler: { ...PLATFORM_MAIL_WAITS } });
      const t = nodemailer.createTransport({ SES: { sesClient, SendEmailCommand } });
      this.senderTransports.set('ses', t);
      this.logger.log(`Amazon SES API ready (region ${region})`);
      return t;
    }

    const host = this.smtpHost();
    if (!host) {
      throw new Error(
        'SMTP is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS in apps/api/.env and restart the API.',
      );
    }

    const zoho = this.isZohoHost(host);
    const port = Number(this.env('SMTP_PORT') ?? (zoho ? 465 : 587));
    const secureExplicit = this.env('SMTP_SECURE');
    const secure =
      secureExplicit === 'true' || (secureExplicit !== 'false' && port === 465);
    const user = this.env('SMTP_USER');
    const pass = this.env('SMTP_PASS');

    const key = this.smtpSettingsKey({
      host,
      port,
      secure,
      user,
      pass,
    });
    if (this.transporter && this.transporterKey === key) {
      return this.transporter;
    }

    if (zoho && user && !user.includes('@')) {
      this.logger.warn('Zoho SMTP_USER should be the full email address (e.g. office@softdigitconsulting.com)');
    }

    const transport = nodemailer.createTransport({
      host,
      port,
      secure,
      requireTLS: !secure && port === 587,
      auth: user && pass ? { user, pass } : undefined,
      tls: { minVersion: 'TLSv1.2', servername: host },
      ...PLATFORM_MAIL_WAITS,
      greetingTimeout: PLATFORM_MAIL_WAITS.connectionTimeout,
    });

    await transport.verify();
    this.transporter = transport;
    this.transporterKey = key;
    this.logger.log(`SMTP ready (${host}:${port}, secure=${secure}${zoho ? ', Zoho' : ''})`);
    return transport;
  }

  async sendMail(args: {
    to: string;
    cc?: string | string[];
    bcc?: string | string[];
    subject: string;
    text: string;
    html: string;
    fromName?: string;
    fromEmail?: string;
    replyTo?: string;
    attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
    transport?: Transporter;
    envelopeFrom?: string;
    /** False keeps the platform's own BCC copy (MAIL_BCC) off this message. */
    platformBcc?: boolean;
    /** Carried by the provider's delivery events (letters, digits, - and _ only), to say whose mail it was. */
    tags?: Record<string, string>;
    /** Extra message headers (for example Auto-Submitted on a forwarded copy). */
    headers?: Record<string, string>;
    /** Ends the send, at whatever step it is. */
    signal?: AbortSignal;
  }): Promise<EmailDeliveryResult> {
    // A staff login without an email: there is nobody to send to.
    if (!hasRealEmail(args.to)) throw new SuppressedRecipientError(args.to);
    const transport = args.transport ?? (await this.getTransporter());
    const from = args.fromEmail ?? this.getFromAddress();
    const replyTo = args.replyTo ?? this.getReplyToAddress();
    const bcc = args.platformBcc === false ? undefined : this.getBccAddress();
    const authUser = args.envelopeFrom ?? this.smtpUser();
    const displayName = cleanDisplayName(args.fromName) || 'SoftdigitIMS';

    const useEnvelopeFrom = authUser && authUser.toLowerCase() === from.toLowerCase();
    const info = await transport.sendMail({
      from: `"${displayName}" <${from}>`,
      replyTo,
      to: args.to,
      cc: args.cc,
      bcc: (args.bcc ?? bcc) || undefined,
      subject: args.subject,
      text: args.text,
      html: args.html,
      attachments: args.attachments,
      // Only on the platform's own provider: a workspace's mail server is none of its business.
      headers: mergeHeaders(args.headers, args.transport ? undefined : this.providerHeaders(args.tags)),
      // An explicit envelope must list every recipient: nodemailer uses it
      // verbatim for RCPT TO, so cc/bcc left out of it are never delivered.
      ...(useEnvelopeFrom
        ? { envelope: { from: authUser, to: envelopeRecipients(args.to, args.cc, (args.bcc ?? bcc) || undefined) } }
        : {}),
      signal: args.signal,
    });

    const rejected = (info as { rejected?: string[] }).rejected;
    if (rejected?.length) {
      throw new Error(`Mail server rejected recipient(s): ${rejected.join(', ')}`);
    }

    const messageId = info.messageId ?? '';
    const providerMessageId = args.transport ? undefined : providerMessageIdOf((info as { response?: string }).response);
    this.logger.log(
      `Email sent to=${args.to} from=${from} replyTo=${replyTo}${bcc ? ` bcc=${bcc}` : ''} messageId=${messageId}${providerMessageId ? ` providerMessageId=${providerMessageId}` : ''}`,
    );

    return { messageId, providerMessageId, to: args.to, from, fromName: displayName, replyTo, bcc };
  }

  /**
   * Headers that make Amazon SES report what happens to the message (SES_CONFIGURATION_SET
   * names the configuration set whose events reach our webhook) and tag it with whose it is.
   * Nothing when delivery tracking is not set up.
   */
  private providerHeaders(tags?: Record<string, string>): Record<string, string> | undefined {
    // A campaign has its own configuration set (open and click tracking, a suppression list that only
    // BOUNCE fills) and never shares the others: with no set configured it is refused, not sent through
    // the transactional one, whose reputation the sign-in codes depend on.
    if (tags?.kind === 'marketing') {
      const marketingSet = this.env('MARKETING_SES_CONFIGURATION_SET');
      if (!marketingSet) throw new MailRefusedError('NO_SENDER', 'Campaign email is not set up: MARKETING_SES_CONFIGURATION_SET is missing.');
      const clean = Object.entries(tags).filter(([name, value]) => TAG_PART.test(name) && TAG_PART.test(value));
      return { 'X-SES-CONFIGURATION-SET': marketingSet, 'X-SES-MESSAGE-TAGS': clean.map(([name, value]) => `${name}=${value}`).join(', ') };
    }
    // A workspace's mail (documents, its Softdigit address, its own domain) has its own set, where
    // the provider's account-wide suppression list is overridden: one workspace's bounced customer
    // must not block that address for every other workspace. Platform mail keeps the account list.
    const businessSet = tags?.kind && BUSINESS_KINDS.has(tags.kind) ? this.env('SES_BUSINESS_CONFIGURATION_SET') : undefined;
    const configurationSet = businessSet ?? this.env('SES_CONFIGURATION_SET');
    if (!configurationSet) return undefined;
    const clean = Object.entries(tags ?? {}).filter(([name, value]) => TAG_PART.test(name) && TAG_PART.test(value));
    return {
      'X-SES-CONFIGURATION-SET': configurationSet,
      ...(clean.length ? { 'X-SES-MESSAGE-TAGS': clean.map(([name, value]) => `${name}=${value}`).join(', ') } : {}),
    };
  }

  /**
   * Sends the platform's own mail (codes, notices, receipts, alerts) and writes it to the system
   * email log with how it went. A failed write never stops the send.
   */
  async sendPlatformMail(args: PlatformMailArgs): Promise<EmailDeliveryResult> {
    try {
      const delivery = await this.deliverPlatformMail(args);
      await this.logPlatformMail(args, { status: 'SENT', delivery });
      return delivery;
    } catch (err) {
      await this.logPlatformMail(args, { status: err instanceof SuppressedRecipientError ? 'SUPPRESSED' : 'FAILED', error: err });
      throw err;
    }
  }

  /**
   * Platform mail that can wait: a workspace notice, an alert to the operators. It is handed to a
   * queue that retries a provider outage five times, and logged once with how it ended. Without a
   * queue (or with the json transport, which cannot fail) it is sent at once. Never for codes or
   * links, and never with files: those go through sendPlatformMail.
   */
  async sendPlatformMailLater(args: Omit<PlatformMailArgs, 'attachments' | 'sensitive'>): Promise<{ queued: boolean }> {
    if (this.platformQueue && !this.useJsonTransport()) {
      try {
        await this.platformQueue.add('send', args, {
          attempts: PLATFORM_MAIL_ATTEMPTS,
          backoff: { type: 'exponential', delay: PLATFORM_MAIL_BACKOFF_MS },
          removeOnComplete: true,
          removeOnFail: 200,
        });
        return { queued: true };
      } catch (err) {
        this.logger.warn(`Platform mail queue unavailable, sending now: ${(err as Error).message}`);
      }
    }
    await this.sendPlatformMail(args);
    return { queued: false };
  }

  /** The send itself, without the log (the queue worker logs once, when the mail has ended). */
  async deliverPlatformMail(args: PlatformMailArgs): Promise<EmailDeliveryResult> {
    const { sensitive, kind, companyId: _companyId, template: _template, ...rest } = args;
    void _companyId;
    void _template;
    // Email plan slice 7: an address that bounced or complained gets only security mail.
    if (!sensitive && this.prisma && (await isSuppressed(this.prisma, args.to).catch(() => false))) {
      this.logger.log(`Platform email not sent: ${args.to} is on the suppression list`);
      throw new SuppressedRecipientError(args.to);
    }
    const sender = this.platformSender(args);
    return this.sendMail({
      ...rest,
      ...(sensitive ? { platformBcc: false } : {}),
      fromName: sender.name,
      fromEmail: sender.email,
      replyTo: sender.replyTo,
      tags: { kind: kind ?? 'platform' },
    });
  }

  /** Who a platform mail says it is from and where replies go. */
  private platformSender(args: Pick<PlatformMailArgs, 'fromName' | 'replyTo'>): { email: string; name: string; replyTo: string } {
    return {
      email: this.getFromAddress(),
      name: cleanDisplayName(args.fromName ?? 'SoftdigitIMS') || 'SoftdigitIMS',
      replyTo: args.replyTo ?? this.getReplyToAddress(),
    };
  }

  /**
   * The sender and the configuration set campaigns go out with, or null when either is missing. Both are
   * required: a campaign is never sent from the transactional address or through its configuration set.
   */
  marketingSettings(): { from: string; configurationSet: string } | null {
    const from = this.env('MARKETING_FROM');
    const configurationSet = this.env('MARKETING_SES_CONFIGURATION_SET');
    return from && isMailboxAddress(from) && configurationSet ? { from, configurationSet } : null;
  }

  /**
   * Sends one campaign email. It is not logged here: the campaign's own recipient row records how it went.
   * Refuses when campaigns are not set up (MARKETING_FROM, MARKETING_SES_CONFIGURATION_SET) or the address
   * is on the suppression list (a bounce or complaint on any platform mail stops campaigns too).
   */
  async deliverMarketingMail(args: MarketingMailArgs): Promise<EmailDeliveryResult> {
    const settings = this.marketingSettings();
    if (!settings) throw new MailRefusedError('NO_SENDER', 'Campaign email is not set up: MARKETING_FROM and MARKETING_SES_CONFIGURATION_SET are required.');
    if (this.prisma && (await isSuppressed(this.prisma, args.to).catch(() => false))) throw new SuppressedRecipientError(args.to);
    return this.sendMail({
      to: args.to,
      subject: args.subject,
      text: args.text,
      html: args.html,
      headers: args.headers,
      fromName: 'SoftdigitIMS',
      fromEmail: settings.from,
      replyTo: EMAIL_BRAND.supportEmail,
      // Campaigns never carry the platform's own copy (MAIL_BCC).
      platformBcc: false,
      tags: { kind: 'marketing', campaign: args.campaignId, recipient: args.recipientId },
    });
  }

  /**
   * Writes a platform mail to the system email log with the kind its caller gave (a workspace notice when it is about
   * a workspace and gave none) and its template. Sensitive mail, and any template that may not keep text, is logged
   * without its body; sensitive mail also with a masked subject.
   */
  async logPlatformMail(
    args: PlatformMailArgs,
    outcome: { status: 'SENT' | 'FAILED' | 'SUPPRESSED'; delivery?: EmailDeliveryResult; error?: unknown; attempts?: number },
  ): Promise<void> {
    await recordSystemMessage(this.prisma, {
      kind: args.kind ?? (args.companyId ? 'notice' : 'platform'),
      template: args.template,
      to: args.to,
      subject: args.subject,
      html: args.html,
      sensitive: Boolean(args.sensitive),
      companyId: args.companyId,
      from: this.platformSender(args),
      ...outcome,
    });
  }

  async sendViaSmtp(
    smtp: SenderSmtpConfig,
    args: {
      to: string;
      cc?: string | string[];
      bcc?: string | string[];
      subject: string;
      text: string;
      html: string;
      fromName?: string;
      fromEmail: string;
      replyTo?: string;
      attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
      headers?: Record<string, string>;
      senderId?: string;
    },
  ): Promise<EmailDeliveryResult> {
    // Tenant-supplied servers are re-checked on every send (settings saved
    // before this check existed, or DNS that changed since).
    await assertPublicSmtpTarget(smtp.host, smtp.port);
    const cacheKey = args.senderId ?? smtp.user;
    const transport = await this.getSenderTransport(cacheKey, smtp);
    return this.sendMail({
      ...args,
      transport,
      envelopeFrom: smtp.user,
      replyTo: args.replyTo ?? args.fromEmail,
      // A business's mail to its own customers, over its own server: the platform never takes a copy.
      platformBcc: false,
      signal: AbortSignal.timeout(SENDER_SMTP_SEND_MS),
    });
  }

  async sendTenantMail(
    companyId: string,
    args: {
      to: string;
      cc?: string | string[];
      bcc?: string | string[];
      subject: string;
      text: string;
      html: string;
      fromName?: string;
      attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
      /** Extra message headers, such as In-Reply-To of an answer. */
      headers?: Record<string, string>;
      /** Where the answer to this message should come, in place of the sender's usual one. */
      replyTo?: string;
    },
    log?: RelayLogOptions,
  ): Promise<EmailDeliveryResult> {
    if (!this.emailSenders) {
      if (this.useJsonTransport()) return this.sendMail({ ...args, transport: await this.getTransporter() });
      throw new MailRefusedError('NO_SENDER', NO_VERIFIED_SENDER_MESSAGE);
    }
    const resolved = await this.emailSenders.resolveBusinessSender(companyId);
    const sender = args.replyTo ? { ...resolved, replyTo: args.replyTo } : resolved;
    if (this.useJsonTransport() && sender.mode === 'tenant_smtp') {
      // The capture sink stands in for the workspace's own mail server.
      return { ...(await this.sendMail({ ...args, transport: await this.getTransporter() })), sentVia: sentViaOf(sender.mode) };
    }
    return this.sendWithSender(sender, args, log);
  }

  /**
   * Sends workspace mail the way `sender` says: over the workspace's own mail server, or from
   * its Softdigit address or its own verified domain through the platform's mail provider. The
   * second kind is counted against the workspace's daily cap (every recipient counts), and a failed
   * send gives its count back. A failure carries the sender it was going out as (mailSenderOf), so
   * the caller's log can say how it was sent even when it was not.
   */
  async sendWithSender(
    sender: ResolvedBusinessSender,
    args: {
      to: string;
      cc?: string | string[];
      bcc?: string | string[];
      subject: string;
      text: string;
      html: string;
      fromName?: string;
      attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
      headers?: Record<string, string>;
    },
    log?: RelayLogOptions,
  ): Promise<EmailDeliveryResult> {
    const info = this.senderInfo(sender, args.fromName);
    try {
      return await this.sendAs(sender, args, info, log);
    } catch (err) {
      throw withMailSender(err, info);
    }
  }

  /** The From and Reply-To a workspace mail goes out with for this sender. */
  private senderInfo(sender: ResolvedBusinessSender, fromName: string | undefined): MailSenderInfo {
    if (sender.mode === 'platform_relay') {
      const name = cleanDisplayName(fromName ?? sender.fromName) || 'SoftdigitIMS';
      return {
        sentVia: 'relay',
        fromEmail: this.getFromAddress(),
        fromName: `${name} via SoftdigitIMS`,
        replyTo: isMailboxAddress(sender.replyTo) ? sender.replyTo : this.getReplyToAddress(),
      };
    }
    return {
      sentVia: sentViaOf(sender.mode),
      fromEmail: sender.fromEmail,
      fromName: cleanDisplayName(fromName ?? sender.fromName) || 'SoftdigitIMS',
      replyTo: sender.mode === 'tenant_smtp' ? (sender.replyTo ?? sender.fromEmail) : sender.replyTo,
    };
  }

  private async sendAs(
    sender: ResolvedBusinessSender,
    args: Parameters<MailService['sendWithSender']>[1],
    info: MailSenderInfo,
    log: RelayLogOptions | undefined,
  ): Promise<EmailDeliveryResult> {
    if (sender.mode === 'tenant_smtp') {
      const sent = await this.sendViaSmtp(sender.smtp, {
        ...args,
        senderId: sender.senderId,
        fromName: args.fromName ?? sender.fromName,
        fromEmail: sender.fromEmail,
        replyTo: sender.replyTo,
      });
      return { ...sent, sentVia: sentViaOf(sender.mode) };
    }

    const recipients = envelopeRecipients(args.to, args.cc, args.bcc).length;

    if (sender.mode === 'platform_relay') {
      return this.sendViaRelay(sender, args, recipients, info, log);
    }

    await this.emailSenders?.reserveWorkspaceMail(sender, recipients);
    try {
      const sent = await this.sendMail({
        ...args,
        fromName: args.fromName ?? sender.fromName,
        fromEmail: sender.fromEmail,
        replyTo: sender.replyTo,
        // The platform's BCC copy is for its own mail, never a workspace's.
        platformBcc: false,
        tags: { kind: sender.mode === 'own_domain' ? 'domain' : 'workspace', company: sender.companyId },
      });
      return { ...sent, sentVia: sentViaOf(sender.mode) };
    } catch (err) {
      await this.emailSenders?.releaseWorkspaceMail(sender, recipients);
      throw err;
    }
  }

  /**
   * A business document from the platform address, "<Business> via SoftdigitIMS", with replies to
   * the business. Counted against the workspace's relay cap, never copied to MAIL_BCC, and tagged
   * as the workspace's mail so a customer's bounce counts toward the workspace's own health, not
   * the platform's suppression list. An address that is known not to exist is not tried again.
   *
   * Every attempt, sent or not, is written to the system email log unless the caller's outbox row
   * records it (`log.outboxLogged`).
   */
  private async sendViaRelay(
    sender: Extract<ResolvedBusinessSender, { mode: 'platform_relay' }>,
    args: Parameters<MailService['sendWithSender']>[1],
    recipients: number,
    info: MailSenderInfo,
    log: RelayLogOptions | undefined,
  ): Promise<EmailDeliveryResult> {
    let delivery: EmailDeliveryResult;
    try {
      if (!this.isConfigured()) throw new MailRefusedError('NO_SENDER', NO_VERIFIED_SENDER_MESSAGE);
      if (this.prisma && (await isSuppressed(this.prisma, args.to, ['BOUNCE']).catch(() => false))) {
        throw new SuppressedRecipientError(args.to);
      }
      await this.emailSenders?.reserveRelay(sender, recipients);
      try {
        const sent = await this.sendMail({
          ...args,
          fromName: info.fromName,
          fromEmail: info.fromEmail,
          replyTo: info.replyTo,
          platformBcc: false,
          tags: { kind: 'business', company: sender.companyId },
        });
        delivery = { ...sent, sentVia: sentViaOf(sender.mode) };
      } catch (err) {
        await this.emailSenders?.releaseRelay(sender, recipients);
        throw err;
      }
    } catch (err) {
      if (!log?.outboxLogged) {
        await this.logRelayMail(sender, args, info, log, { status: err instanceof SuppressedRecipientError ? 'SUPPRESSED' : 'FAILED', error: err });
      }
      throw err;
    }
    if (!log?.outboxLogged) await this.logRelayMail(sender, args, info, log, { status: 'SENT', delivery });
    return delivery;
  }

  /** A relay send that no outbox row records, in the system email log as the workspace's mail (kind business). */
  private async logRelayMail(
    sender: Extract<ResolvedBusinessSender, { mode: 'platform_relay' }>,
    args: Parameters<MailService['sendWithSender']>[1],
    info: MailSenderInfo,
    log: RelayLogOptions | undefined,
    outcome: { status: 'SENT' | 'FAILED' | 'SUPPRESSED'; delivery?: EmailDeliveryResult; error?: unknown },
  ): Promise<void> {
    await recordSystemMessage(this.prisma, {
      kind: 'business',
      template: log?.template ?? null,
      to: args.to,
      subject: args.subject,
      html: args.html,
      sensitive: false,
      companyId: sender.companyId,
      from: { email: info.fromEmail, name: info.fromName, replyTo: info.replyTo },
      ...outcome,
    });
  }

  /**
   * Workspace mail that must not wait for the workspace to connect its own sender (team
   * invitations). Goes from the workspace's verified sender when it has one, otherwise from
   * the platform's no-reply address under the workspace's name, with replies to
   * `platformReplyTo`. A sender that is set up but fails to send still reports its error:
   * falling back then would hide a broken mail server from its owner.
   */
  async sendTenantMailOrPlatform(
    companyId: string,
    args: {
      to: string;
      cc?: string | string[];
      bcc?: string | string[];
      subject: string;
      text: string;
      html: string;
      fromName?: string;
      /** Reply-To for the fallback only; the workspace's own sender keeps its own address. */
      platformReplyTo?: string;
      attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
    },
    log?: Omit<RelayLogOptions, 'outboxLogged'>,
  ): Promise<EmailDeliveryResult> {
    const { platformReplyTo, ...mail } = args;
    if (!this.emailSenders) {
      if (this.useJsonTransport()) return this.sendTenantMail(companyId, mail, log);
      throw new MailRefusedError('NO_SENDER', NO_VERIFIED_SENDER_MESSAGE);
    }
    // The workspace's own sender, else the platform address under the workspace's name. On the
    // platform address a reply reaches the person who invited, not the shop's general address.
    let sender = await this.emailSenders.resolveBusinessSender(companyId);
    if (sender.mode === 'platform_relay' && isMailboxAddress(platformReplyTo)) {
      sender = { ...sender, replyTo: platformReplyTo as string };
    }
    return this.sendWithSender(sender, mail, log);
  }

  /**
   * Who a business email from this workspace would come from right now, for the composer to tell
   * the person ("Sent as Acme via SoftdigitIMS"). Null when it could not be sent at all.
   */
  async describeBusinessSender(
    companyId: string,
  ): Promise<{ mode: ReturnType<typeof sentViaOf>; fromName: string; fromEmail: string; replyTo: string | null } | null> {
    if (!this.emailSenders) return null;
    try {
      const sender = await this.emailSenders.resolveBusinessSender(companyId);
      return {
        mode: sentViaOf(sender.mode),
        fromName: sender.fromName,
        fromEmail: sender.mode === 'platform_relay' ? this.getFromAddress() : sender.fromEmail,
        replyTo: sender.replyTo || null,
      };
    } catch {
      return null;
    }
  }

  /** Short RFQ reference shown in the invite; not a credential. */
  rfqPortalAccessCode(rfqId: string): string {
    return rfqId.replace(/-/g, '').slice(0, 8).toUpperCase();
  }

  buildRfqInviteContent(args: {
    rfqId: string;
    rfqNumber: string;
    rfqTitle: string;
    deadline?: Date | null;
    supplierId: string;
    supplierName: string;
    /** The business sending the RFQ (its shop name). */
    companyName?: string | null;
  }): RfqInviteEmailContent {
    const token = signSupplierPortalToken({
      rfqId: args.rfqId,
      supplierId: args.supplierId,
      expiresAt: supplierPortalTokenExpiry(args.deadline),
    });
    const portalUrl = buildSupplierPortalSubmitUrl(this.config, token);
    const deadline = args.deadline
      ? args.deadline.toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })
      : null;

    return {
      supplierName: args.supplierName,
      rfqNumber: args.rfqNumber,
      rfqTitle: args.rfqTitle,
      deadline,
      portalUrl,
      accessCode: this.rfqPortalAccessCode(args.rfqId),
      companyName: args.companyName ?? null,
    };
  }

  async sendRfqInvites(args: {
    companyId: string;
    rfqId: string;
    rfqNumber: string;
    rfqTitle: string;
    deadline?: Date | null;
    /** The business sending the RFQ: heads and signs the invitation. */
    companyName?: string | null;
    recipients: RfqInviteRecipient[];
    shopId?: string | null;
    prepareInvite?: (content: RfqInviteEmailContent) =>
      | { enabled: false }
      | { enabled: true; subject: string; text: string; html: string; cc?: string[]; bcc?: string[] };
    attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
    /**
     * Sends and logs one invitation in the caller's place (the workspace's email log). It reports how
     * it went instead of throwing. Without it the invitation is sent directly and not logged.
     */
    deliver?: (
      mail: RfqInviteMail,
      recipient: RfqInviteRecipient,
    ) => Promise<{ sent: boolean; queued: boolean; messageId?: string; error?: string }>;
  }): Promise<RfqInviteDeliverySummary> {
    if (!this.useJsonTransport() && !this.emailSenders) {
      return {
        configured: false,
        sent: 0,
        failed: 0,
        skipped: args.recipients.length,
        results: args.recipients.map((r) => ({
          supplierId: r.supplierId,
          supplierName: r.supplierName,
          email: r.email,
          status: 'skipped',
          error: NO_VERIFIED_SENDER_MESSAGE,
        })),
      };
    }

    // Checked once up front, so a paused or blocked workspace gets one clear answer instead of one
    // failure per supplier. Each send resolves the sender again (the same decision).
    try {
      if (!this.useJsonTransport()) {
        const sender = await this.emailSenders!.resolveBusinessSender(args.companyId);
        if (sender.mode === 'platform_relay' && !this.isConfigured()) throw new MailRefusedError('NO_SENDER', NO_VERIFIED_SENDER_MESSAGE);
      }
    } catch (err) {
      const message = (err as Error).message;
      return {
        configured: false,
        sent: 0,
        failed: args.recipients.length,
        skipped: 0,
        results: args.recipients.map((r) => ({
          supplierId: r.supplierId,
          supplierName: r.supplierName,
          email: r.email,
          status: 'failed',
          error: message,
        })),
      };
    }

    try {
      await this.getTransporter().catch(() => undefined);
    } catch {
      // tenant SMTP is resolved per send
    }

    const results: RfqInviteEmailResult[] = [];

    for (const recipient of args.recipients) {
      const email = recipient.email?.trim();
      if (!email) {
        results.push({
          supplierId: recipient.supplierId,
          supplierName: recipient.supplierName,
          email: '',
          status: 'skipped',
          error: 'Supplier has no email address',
        });
        continue;
      }

      const content = this.buildRfqInviteContent({
        rfqId: args.rfqId,
        rfqNumber: args.rfqNumber,
        rfqTitle: args.rfqTitle,
        deadline: args.deadline,
        supplierId: recipient.supplierId,
        supplierName: recipient.supplierName,
        companyName: args.companyName,
      });

      const prepared = args.prepareInvite?.(content);
      if (prepared && !prepared.enabled) {
        results.push({
          supplierId: recipient.supplierId,
          supplierName: recipient.supplierName,
          email,
          status: 'skipped',
          error: 'Email template disabled',
        });
        continue;
      }

      try {
        const mailArgs = {
          to: email,
          subject: prepared?.enabled ? prepared.subject : rfqInviteSubject(content),
          text: prepared?.enabled ? prepared.text : rfqInviteText(content),
          html: prepared?.enabled ? prepared.html : rfqInviteHtml(content),
          cc: prepared?.enabled ? prepared.cc : undefined,
          bcc: prepared?.enabled ? prepared.bcc : undefined,
          attachments: args.attachments,
        };
        if (args.deliver) {
          const outcome = await args.deliver(mailArgs, recipient);
          const accepted = outcome.sent || outcome.queued;
          if (!accepted) this.logger.error(`RFQ invite email failed for ${email}: ${outcome.error ?? 'Send failed'}`);
          results.push({
            supplierId: recipient.supplierId,
            supplierName: recipient.supplierName,
            email,
            status: accepted ? 'sent' : 'failed',
            messageId: outcome.messageId,
            error: accepted ? undefined : (outcome.error ?? 'Send failed'),
            queued: outcome.queued && !outcome.sent ? true : undefined,
          });
          continue;
        }
        const delivery = await this.sendTenantMail(args.companyId, mailArgs, { template: 'rfq_invite' });
        results.push({
          supplierId: recipient.supplierId,
          supplierName: recipient.supplierName,
          email,
          status: 'sent',
          messageId: delivery.messageId || undefined,
        });
      } catch (err) {
        const message = (err as Error).message ?? 'Send failed';
        this.logger.error(`RFQ invite email failed for ${email}: ${message}`);
        results.push({
          supplierId: recipient.supplierId,
          supplierName: recipient.supplierName,
          email,
          status: 'failed',
          error: message,
        });
      }
    }

    return {
      configured: true,
      sent: results.filter((r) => r.status === 'sent').length,
      failed: results.filter((r) => r.status === 'failed').length,
      skipped: results.filter((r) => r.status === 'skipped').length,
      results,
    };
  }

  buildSalesQuotationEmailContent(args: {
    customerName: string;
    quoteNumber: string;
    quoteDate: Date;
    validUntil?: Date | null;
    shopName: string;
    remarks?: string | null;
    totalValue: string | number | { toString(): string };
    items: Array<{
      quantity: string | number | { toString(): string };
      uom: string;
      unitPrice: string | number | { toString(): string };
      lineValue: string | number | { toString(): string };
      product: { productCode: string; description: string };
    }>;
    companyName?: string;
    portalUrl?: string | null;
    isRevision?: boolean;
  }): SalesQuotationEmailContent {
    const formatDate = (d: Date) =>
      d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const formatMoney = (v: string | number | { toString(): string }) => {
      const n = Number(v);
      return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 2,
      }).format(Number.isFinite(n) ? n : 0);
    };

    return {
      customerName: args.customerName,
      quoteNumber: args.quoteNumber,
      quoteDate: formatDate(args.quoteDate),
      validUntil: args.validUntil ? formatDate(args.validUntil) : null,
      shopName: args.shopName,
      remarks: args.remarks ?? null,
      // The quotation is the workspace's, never the platform's: fall back to the shop's own name.
      companyName: args.companyName ?? args.shopName,
      portalUrl: args.portalUrl ?? null,
      isRevision: args.isRevision ?? false,
      totalValue: formatMoney(args.totalValue),
      lines: args.items.map((item) => ({
        code: item.product.productCode,
        description: item.product.description,
        quantity: String(item.quantity),
        uom: item.uom,
        unitPrice: formatMoney(item.unitPrice),
        lineValue: formatMoney(item.lineValue),
      })),
    };
  }

  async sendSalesQuotationToCustomer(args: {
    companyId: string;
    to: string;
    content: SalesQuotationEmailContent;
    overrides?: { subject: string; text: string; html: string; cc?: string[]; bcc?: string[] };
    attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
    /** How a send from the platform address is logged (document email passes outboxLogged: its row records it). */
    log?: RelayLogOptions;
  }): Promise<EmailDeliveryResult> {
    const baseText = args.overrides?.text ?? salesQuotationText(args.content);
    const baseHtml = args.overrides?.html ?? salesQuotationHtml(args.content);
    return this.sendTenantMail(args.companyId, {
      to: args.to,
      subject: args.overrides?.subject ?? salesQuotationSubject(args.content),
      text: ensureSalesQuotationPortalText(baseText, args.content.portalUrl),
      html: ensureSalesQuotationPortalCta(
        baseHtml,
        args.content.portalUrl,
        args.content.isRevision ?? false,
      ),
      cc: args.overrides?.cc,
      bcc: args.overrides?.bcc,
      fromName: args.content.companyName,
      attachments: args.attachments,
    }, args.log);
  }

  async sendPurchaseOrderToSupplier(args: {
    companyId: string;
    to: string;
    content: PurchaseOrderEmailContent;
    attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
    overrides?: { subject: string; text: string; html: string; cc?: string[]; bcc?: string[] };
    /** How a send from the platform address is logged (document email passes outboxLogged: its row records it). */
    log?: RelayLogOptions;
  }): Promise<EmailDeliveryResult> {
    return this.sendTenantMail(args.companyId, {
      to: args.to,
      subject: args.overrides?.subject ?? purchaseOrderSubject(args.content),
      text: args.overrides?.text ?? purchaseOrderText(args.content),
      html: args.overrides?.html ?? purchaseOrderHtml(args.content),
      cc: args.overrides?.cc,
      bcc: args.overrides?.bcc,
      fromName: args.content.companyName,
      attachments: args.attachments,
    }, args.log);
  }

  async sendSupplierReturnNotice(args: {
    companyId: string;
    to: string;
    cc?: string | string[];
    content: ReturnNoticeEmailContent;
    attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
    overrides?: { subject: string; text: string; html: string; cc?: string[]; bcc?: string[] };
    /** How a send from the platform address is logged (document email passes outboxLogged: its row records it). */
    log?: RelayLogOptions;
  }): Promise<EmailDeliveryResult> {
    return this.sendTenantMail(args.companyId, {
      to: args.to,
      cc: args.overrides?.cc ?? args.cc,
      subject: args.overrides?.subject ?? returnNoticeSubject(args.content),
      text: args.overrides?.text ?? returnNoticeText(args.content),
      html: args.overrides?.html ?? returnNoticeHtml(args.content),
      bcc: args.overrides?.bcc,
      fromName: args.content.companyName,
      attachments: args.attachments,
    }, args.log);
  }

  async sendPasswordResetOtp(args: {
    to: string;
    userName: string;
    otpCode: string;
    expiresMinutes: number;
  }): Promise<EmailDeliveryResult> {
    if (!this.isConfigured()) {
      throw new Error(
        'SMTP is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS in apps/api/.env and restart the API.',
      );
    }

    const content: PasswordResetOtpEmailContent = {
      userName: args.userName,
      email: args.to,
      otpCode: args.otpCode,
      expiresMinutes: args.expiresMinutes,
    };

    return this.sendPlatformMail({
      to: args.to,
      subject: passwordResetOtpSubject(),
      text: passwordResetOtpText(content),
      html: passwordResetOtpHtml(content),
      fromName: 'SoftdigitIMS',
      sensitive: true,
      template: 'password_reset_otp',
    });
  }

  async sendPasswordResetLink(args: {
    to: string;
    userName: string;
    token: string;
    expiresMinutes: number;
  }): Promise<EmailDeliveryResult> {
    if (!this.isConfigured()) {
      throw new Error(
        'SMTP is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS in apps/api/.env and restart the API.',
      );
    }

    const content: PasswordResetLinkEmailContent = {
      userName: args.userName,
      email: args.to,
      resetUrl: buildPasswordResetUrl(this.config, args.token),
      expiresMinutes: args.expiresMinutes,
    };

    return this.sendPlatformMail({
      to: args.to,
      subject: passwordResetLinkSubject(),
      text: passwordResetLinkText(content),
      html: passwordResetLinkHtml(content),
      fromName: 'SoftdigitIMS',
      sensitive: true,
      template: 'password_reset_link',
    });
  }

  async sendInvoiceCreated(args: {
    companyId: string;
    to: string;
    content: import('./transactional-email.templates').InvoiceCreatedEmailContent;
    overrides?: { subject: string; text: string; html: string; cc?: string[]; bcc?: string[] };
    attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
    /** How a send from the platform address is logged (document email passes outboxLogged: its row records it). */
    log?: RelayLogOptions;
  }): Promise<EmailDeliveryResult> {
    const {
      invoiceCreatedHtml,
      invoiceCreatedSubject,
      invoiceCreatedText,
    } = await import('./transactional-email.templates');
    return this.sendTenantMail(args.companyId, {
      to: args.to,
      subject: args.overrides?.subject ?? invoiceCreatedSubject(args.content),
      text: args.overrides?.text ?? invoiceCreatedText(args.content),
      html: args.overrides?.html ?? invoiceCreatedHtml(args.content),
      cc: args.overrides?.cc,
      bcc: args.overrides?.bcc,
      fromName: args.content.companyName,
      attachments: args.attachments,
    }, args.log);
  }

  async sendPaymentReceived(args: {
    companyId: string;
    to: string;
    content: import('./transactional-email.templates').PaymentReceivedEmailContent;
    overrides?: { subject: string; text: string; html: string; cc?: string[]; bcc?: string[] };
    attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
    /** How a send from the platform address is logged (document email passes outboxLogged: its row records it). */
    log?: RelayLogOptions;
  }): Promise<EmailDeliveryResult> {
    const {
      paymentReceivedHtml,
      paymentReceivedSubject,
      paymentReceivedText,
    } = await import('./transactional-email.templates');
    return this.sendTenantMail(args.companyId, {
      to: args.to,
      subject: args.overrides?.subject ?? paymentReceivedSubject(args.content),
      text: args.overrides?.text ?? paymentReceivedText(args.content),
      html: args.overrides?.html ?? paymentReceivedHtml(args.content),
      cc: args.overrides?.cc,
      bcc: args.overrides?.bcc,
      fromName: args.content.companyName,
      attachments: args.attachments,
    }, args.log);
  }

  async sendSalesOrderToCustomer(args: {
    companyId: string;
    to: string;
    content: import('./transactional-email.templates').SalesOrderCustomerEmailContent;
    overrides?: { subject: string; text: string; html: string; cc?: string[]; bcc?: string[] };
    attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
    /** How a send from the platform address is logged (document email passes outboxLogged: its row records it). */
    log?: RelayLogOptions;
  }): Promise<EmailDeliveryResult> {
    const {
      salesOrderCustomerHtml,
      salesOrderCustomerSubject,
      salesOrderCustomerText,
    } = await import('./transactional-email.templates');
    return this.sendTenantMail(args.companyId, {
      to: args.to,
      subject: args.overrides?.subject ?? salesOrderCustomerSubject(args.content),
      text: args.overrides?.text ?? salesOrderCustomerText(args.content),
      html: args.overrides?.html ?? salesOrderCustomerHtml(args.content),
      cc: args.overrides?.cc,
      bcc: args.overrides?.bcc,
      fromName: args.content.companyName,
      attachments: args.attachments,
    }, args.log);
  }

  async sendSupplierBillIssued(args: {
    companyId: string;
    to: string;
    content: import('./transactional-email.templates').SupplierBillIssuedEmailContent;
    overrides?: { subject: string; text: string; html: string; cc?: string[]; bcc?: string[] };
    attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
    /** How a send from the platform address is logged (document email passes outboxLogged: its row records it). */
    log?: RelayLogOptions;
  }): Promise<EmailDeliveryResult> {
    const {
      supplierBillIssuedHtml,
      supplierBillIssuedSubject,
      supplierBillIssuedText,
    } = await import('./transactional-email.templates');
    return this.sendTenantMail(args.companyId, {
      to: args.to,
      subject: args.overrides?.subject ?? supplierBillIssuedSubject(args.content),
      text: args.overrides?.text ?? supplierBillIssuedText(args.content),
      html: args.overrides?.html ?? supplierBillIssuedHtml(args.content),
      cc: args.overrides?.cc,
      bcc: args.overrides?.bcc,
      fromName: args.content.companyName,
      attachments: args.attachments,
    }, args.log);
  }

  async sendGoodsReceiptToSupplier(args: {
    companyId: string;
    to: string;
    content: import('./transactional-email.templates').GoodsReceiptSupplierEmailContent;
    overrides?: { subject: string; text: string; html: string; cc?: string[]; bcc?: string[] };
    attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
    /** How a send from the platform address is logged (document email passes outboxLogged: its row records it). */
    log?: RelayLogOptions;
  }): Promise<EmailDeliveryResult> {
    const {
      goodsReceiptSupplierHtml,
      goodsReceiptSupplierSubject,
      goodsReceiptSupplierText,
    } = await import('./transactional-email.templates');
    return this.sendTenantMail(args.companyId, {
      to: args.to,
      subject: args.overrides?.subject ?? goodsReceiptSupplierSubject(args.content),
      text: args.overrides?.text ?? goodsReceiptSupplierText(args.content),
      html: args.overrides?.html ?? goodsReceiptSupplierHtml(args.content),
      cc: args.overrides?.cc,
      bcc: args.overrides?.bcc,
      fromName: args.content.companyName,
      attachments: args.attachments,
    }, args.log);
  }

  async sendSupplierPaymentRecorded(args: {
    companyId: string;
    to: string;
    content: import('./transactional-email.templates').SupplierPaymentRecordedEmailContent;
    overrides?: { subject: string; text: string; html: string; cc?: string[]; bcc?: string[] };
    attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
    /** How a send from the platform address is logged (document email passes outboxLogged: its row records it). */
    log?: RelayLogOptions;
  }): Promise<EmailDeliveryResult> {
    const {
      supplierPaymentRecordedHtml,
      supplierPaymentRecordedSubject,
      supplierPaymentRecordedText,
    } = await import('./transactional-email.templates');
    return this.sendTenantMail(args.companyId, {
      to: args.to,
      subject: args.overrides?.subject ?? supplierPaymentRecordedSubject(args.content),
      text: args.overrides?.text ?? supplierPaymentRecordedText(args.content),
      html: args.overrides?.html ?? supplierPaymentRecordedHtml(args.content),
      cc: args.overrides?.cc,
      bcc: args.overrides?.bcc,
      fromName: args.content.companyName,
      attachments: args.attachments,
    }, args.log);
  }

  async sendSupplierDeletionConfirm(args: {
    adminEmail: string;
    supplierName: string;
    supplierCode: string;
    requestedByName: string;
    confirmToken: string;
    rfqCount: number;
    quotationCount: number;
    contractCount: number;
    purchaseOrderCount: number;
  }): Promise<void> {
    const confirmUrl = buildSupplierDeleteConfirmUrl(this.config, args.confirmToken);
    const content = {
      supplierName: args.supplierName,
      supplierCode: args.supplierCode,
      requestedByName: args.requestedByName,
      confirmUrl,
      rfqCount: args.rfqCount,
      quotationCount: args.quotationCount,
      contractCount: args.contractCount,
      purchaseOrderCount: args.purchaseOrderCount,
    };
    await this.sendPlatformMail({
      to: args.adminEmail,
      subject: supplierDeletionSubject(args.supplierName),
      text: supplierDeletionText(content),
      html: supplierDeletionHtml(content),
      // The confirmation link deletes a supplier: it goes to the administrator only.
      sensitive: true,
      template: 'supplier_deletion_confirm',
    }).then(() => undefined);
  }
}

/** The caller's headers with the provider's on top; undefined when there are none. */
function mergeHeaders(...sets: Array<Record<string, string> | undefined>): Record<string, string> | undefined {
  const merged = Object.assign({}, ...sets.filter(Boolean)) as Record<string, string>;
  return Object.keys(merged).length ? merged : undefined;
}

/** Amazon SES message tag names and values: letters, digits, dashes and underscores. */
const TAG_PART = /^[A-Za-z0-9_-]{1,128}$/;

/** Mail tags whose messages go through the workspace configuration set (SES_BUSINESS_CONFIGURATION_SET). */
const BUSINESS_KINDS = new Set(['business', 'workspace', 'domain']);

/**
 * A display name that cannot break out of its quotes or add an address or a header: a shop name
 * becomes the sender name on the platform's own domain, so it is cleaned before it is used.
 */
export function cleanDisplayName(value: string | null | undefined): string {
  return String(value ?? '')
    // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed here
    .replace(/[\u0000-\u001f\u007f"<>\\@]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/**
 * The provider's id from its acceptance line. Amazon SES answers "250 Ok <id>", and that id
 * (not the Message-ID header we generate) is what its delivery events refer to.
 */
export function providerMessageIdOf(response: string | undefined): string | undefined {
  const value = String(response ?? '').trim();
  // SES over SMTP answers "250 Ok <id>"; the SES API transport gives the bare id.
  const id = /^250\s+ok\s+([A-Za-z0-9-]{16,128})$/i.exec(value)?.[1] ?? /^([A-Za-z0-9-]{16,128})$/.exec(value)?.[1];
  return id || undefined;
}

function envelopeRecipients(...lists: Array<string | string[] | null | undefined>): string[] {
  return lists.flatMap((v) => (v == null ? [] : Array.isArray(v) ? v : [v])).filter(Boolean);
}
