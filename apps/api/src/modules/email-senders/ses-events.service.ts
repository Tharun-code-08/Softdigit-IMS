import { ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { DocumentEmailStatus, PlatformNotificationCategory, PlatformNotificationSeverity } from '@prisma/client';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../common/cache/redis.provider';
import {
  fetchSnsCertificate,
  isSnsUrl,
  parseSnsMessage,
  verifySnsSignature,
  type FetchCertificate,
  type SnsMessage,
} from '../../common/mail/sns-message';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformNotificationService } from '../platform-notifications/platform-notification.service';
import { WorkspaceMailService, workspaceMailDay } from './workspace-mail.service';

/** The parts of an Amazon SES event this service reads. */
type SesEvent = {
  eventType?: string;
  notificationType?: string;
  mail?: { messageId?: string; timestamp?: string; destination?: string[]; tags?: Record<string, string[] | undefined> };
  delivery?: { recipients?: string[] };
  bounce?: { bounceType?: string; bounceSubType?: string; bouncedRecipients?: Array<{ emailAddress?: string; diagnosticCode?: string }> };
  complaint?: { complainedRecipients?: Array<{ emailAddress?: string }>; complaintFeedbackType?: string };
  reject?: { reason?: string };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The provider did not try the address because it bounced or complained before: no new evidence about the sender. */
const SUPPRESSED = new Set(['OnAccountSuppressionList', 'OnTenantSuppressionList', 'Suppressed']);
const DEDUPE_SECONDS = 7 * 86_400;

export type SesEventOutcome = { ok: true; handled: string };

/**
 * What happened to mail sent through Amazon SES. SES publishes events to an SNS topic and SNS
 * posts them to the webhook. A message is acted on only when it is for our topic
 * (SES_EVENTS_TOPIC_ARN) and Amazon's signature on it checks out.
 *
 * A delivery, bounce or spam complaint updates the sent document in the email log. For mail
 * from a workspace's own address the events are also counted per workspace, and a workspace
 * with too many bounces or complaints is paused before it can hurt delivery for everyone.
 */
@Injectable()
export class SesEventsService {
  private readonly logger = new Logger(SesEventsService.name);
  /** Replaced in tests; in production the certificate comes from Amazon over https. */
  fetchCertificate: FetchCertificate = fetchSnsCertificate;
  /** Replaced in tests; confirms a topic subscription by visiting Amazon's link. */
  confirmSubscription: (url: string) => Promise<void> = async (url) => {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`subscription confirmation failed: ${response.status}`);
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly workspaceMail: WorkspaceMailService,
    private readonly moduleRef: ModuleRef,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null = null,
  ) {}

  private topicArn(): string | null {
    const arn = String(this.config.get<string>('SES_EVENTS_TOPIC_ARN') ?? process.env.SES_EVENTS_TOPIC_ARN ?? '').trim();
    return arn || null;
  }

  /** Handles one webhook request body. Throws for anything that is not a signed message for our topic. */
  async handle(raw: unknown): Promise<SesEventOutcome> {
    const topicArn = this.topicArn();
    if (!topicArn) throw new NotFoundException();
    const message = parseSnsMessage(raw);
    if (!message) throw new UnauthorizedException('Not an SNS message');
    // The topic is checked before anything is fetched, so a stranger cannot make us do work.
    if (message.TopicArn !== topicArn) throw new ForbiddenException('Unexpected topic');
    if (!(await verifySnsSignature(message, this.fetchCertificate))) throw new UnauthorizedException('Invalid signature');

    if (message.Type === 'SubscriptionConfirmation') {
      if (!isSnsUrl(message.SubscribeURL)) throw new ForbiddenException('Unexpected confirmation link');
      await this.confirmSubscription(message.SubscribeURL!);
      this.logger.log(`Subscribed to ${topicArn}`);
      return { ok: true, handled: 'subscription-confirmed' };
    }
    if (message.Type === 'UnsubscribeConfirmation') {
      this.logger.warn(`Unsubscribed from ${topicArn}: delivery events will stop arriving`);
      return { ok: true, handled: 'unsubscribed' };
    }
    if (!(await this.firstDelivery(message))) return { ok: true, handled: 'duplicate' };

    let event: SesEvent;
    try {
      event = JSON.parse(message.Message) as SesEvent;
    } catch {
      return { ok: true, handled: 'ignored' };
    }
    const handled = await TenantContext.runWithSystemAccess(() => this.apply(event));
    return { ok: true, handled };
  }

  /** SNS delivers at least once: a message id is acted on once. Without Redis every delivery is processed. */
  private async firstDelivery(message: SnsMessage): Promise<boolean> {
    if (!this.redis) return true;
    try {
      return (await this.redis.set(`ses-event:${message.MessageId}`, '1', 'EX', DEDUPE_SECONDS, 'NX')) === 'OK';
    } catch {
      return true;
    }
  }

  private async apply(event: SesEvent): Promise<string> {
    const type = String(event.eventType ?? event.notificationType ?? '');
    const providerMessageId = event.mail?.messageId;
    if (!providerMessageId) return 'ignored';
    const tagged = event.mail?.tags?.company?.[0];
    const companyId = tagged && UUID.test(tagged) ? tagged : null;
    const day = workspaceMailDay(event.mail?.timestamp ? new Date(event.mail.timestamp) : new Date());
    const recipients = (count: number | undefined) => Math.max(count ?? 0, 1);

    switch (type) {
      case 'Send': {
        if (companyId) await this.workspaceMail.addStats(companyId, day, { sent: recipients(event.mail?.destination?.length) });
        return 'send';
      }
      case 'Delivery': {
        await this.prisma.documentEmailOutbox.updateMany({
          where: { providerMessageId, status: DocumentEmailStatus.SENT },
          data: { status: DocumentEmailStatus.DELIVERED, deliveredAt: new Date() },
        });
        if (companyId) await this.workspaceMail.addStats(companyId, day, { delivered: recipients(event.delivery?.recipients?.length) });
        return 'delivery';
      }
      case 'Bounce': {
        const bounce = event.bounce ?? {};
        const first = bounce.bouncedRecipients?.[0];
        const detail = (first?.diagnosticCode || bounce.bounceSubType || bounce.bounceType || 'not delivered').slice(0, 300);
        await this.prisma.documentEmailOutbox.updateMany({
          where: { providerMessageId, status: { in: [DocumentEmailStatus.SENT, DocumentEmailStatus.DELIVERED] } },
          data: { status: DocumentEmailStatus.BOUNCED, lastError: `Not delivered: ${detail}` },
        });
        // Only an address that does not exist says something about the sender's list. A full
        // mailbox does not, and an address the provider already refuses was never tried.
        const counts = bounce.bounceType === 'Permanent' && !SUPPRESSED.has(String(bounce.bounceSubType));
        if (companyId && counts) {
          await this.workspaceMail.addStats(companyId, day, { bounced: recipients(bounce.bouncedRecipients?.length) });
          await this.pauseIfUnhealthy(companyId);
        }
        if (!companyId && counts) this.logger.warn(`Platform mail bounced (${providerMessageId}): ${detail}`);
        return 'bounce';
      }
      case 'Complaint': {
        await this.prisma.documentEmailOutbox.updateMany({
          where: { providerMessageId, status: { in: [DocumentEmailStatus.SENT, DocumentEmailStatus.DELIVERED] } },
          data: { status: DocumentEmailStatus.COMPLAINED, lastError: 'The recipient marked this email as spam.' },
        });
        if (companyId) {
          await this.workspaceMail.addStats(companyId, day, { complained: recipients(event.complaint?.complainedRecipients?.length) });
          await this.pauseIfUnhealthy(companyId);
        } else {
          this.logger.warn(`Platform mail marked as spam (${providerMessageId})`);
        }
        return 'complaint';
      }
      case 'Reject': {
        await this.prisma.documentEmailOutbox.updateMany({
          where: { providerMessageId, status: DocumentEmailStatus.SENT },
          data: { status: DocumentEmailStatus.FAILED, lastError: `Rejected by the mail provider: ${(event.reject?.reason ?? 'unknown').slice(0, 200)}` },
        });
        return 'reject';
      }
      default:
        return 'ignored';
    }
  }

  private async pauseIfUnhealthy(companyId: string): Promise<void> {
    const reason = await this.workspaceMail.pauseIfUnhealthy(companyId);
    if (!reason) return;
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true } });
    // Looked up when needed: the platform notifications module imports the mail module, which imports this one.
    let notifications: PlatformNotificationService | null = null;
    try {
      notifications = this.moduleRef.get(PlatformNotificationService, { strict: false });
    } catch {
      notifications = null;
    }
    await notifications
      ?.dispatch({
        category: PlatformNotificationCategory.HEALTH,
        severity: PlatformNotificationSeverity.HIGH,
        notificationKey: 'workspace_mail_paused',
        title: `Workspace mail paused: ${company?.companyName ?? companyId}`,
        message: `Sending from this workspace's Softdigit address was paused automatically: ${reason}. Review it, then resume it from the platform API when the cause is fixed.`,
        referenceType: 'COMPANY',
        referenceId: companyId,
        companyId,
        emailImmediate: true,
      })
      .catch((error) => this.logger.warn(`Could not raise the pause alert: ${String(error)}`));
  }
}
