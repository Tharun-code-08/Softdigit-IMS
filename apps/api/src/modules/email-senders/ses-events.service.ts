import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { DocumentEmailStatus, PlatformNotificationCategory, PlatformNotificationSeverity, SystemEmailStatus } from '@prisma/client';
import { recordSuppression, recordWorkspaceSuppression } from '../../common/mail/email-suppression';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import {
  recipientLocator,
  recordRecipientBounced,
  recordRecipientClicked,
  recordRecipientComplained,
  recordRecipientDelivered,
  recordRecipientOpened,
  recordRecipientRejected,
} from '../platform-marketing/marketing-recipient-events';
import { PlatformNotificationService } from '../platform-notifications/platform-notification.service';
import { SnsGateService } from './sns-gate.service';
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
  open?: { timestamp?: string };
  click?: { timestamp?: string; link?: string };
};

/** Mail tags (the `kind` the sender put on the message) that belong to one workspace's own health. */
const WORKSPACE_KINDS = new Set(['business', 'workspace', 'domain']);
/** Mail tags whose bounces and complaints belong on the platform's suppression list. */
const PLATFORM_KINDS = new Set(['platform', 'internal']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The provider did not try the address because it bounced or complained before: no new evidence about the sender. */
const SUPPRESSED = new Set(['OnAccountSuppressionList', 'OnTenantSuppressionList', 'Suppressed']);
export type SesEventOutcome = { ok: true; handled: string };

/**
 * What happened to mail sent through Amazon SES. SES publishes events to an SNS topic and SNS
 * posts them to the webhook. A message is acted on only when it is for our topic
 * (SES_EVENTS_TOPIC_ARN) and Amazon's signature on it checks out.
 *
 * A delivery, bounce or spam complaint updates the sent mail in the email log (the workspace's log for
 * business mail, the system log for the platform's own). What the
 * mail was (the `kind` tag) decides the rest: a workspace's mail (documents, its Softdigit
 * address, its own domain) is counted per workspace, and a workspace with too many bounces or
 * complaints is paused before it can hurt delivery for everyone; platform mail puts a bounced
 * address on the suppression list; the copy of a customer's reply sent to the owner is only
 * logged; an address a workspace's mail bounced to or was reported by goes on that workspace's own
 * blocked list, which its later sends check. Events with no `kind` (mail sent before it existed) follow their company tag.
 */
@Injectable()
export class SesEventsService {
  private readonly logger = new Logger(SesEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly workspaceMail: WorkspaceMailService,
    private readonly moduleRef: ModuleRef,
    private readonly gate: SnsGateService,
  ) {}

  private topicArn(): string | null {
    const arn = String(this.config.get<string>('SES_EVENTS_TOPIC_ARN') ?? process.env.SES_EVENTS_TOPIC_ARN ?? '').trim();
    return arn || null;
  }

  /** Handles one webhook request body. Throws for anything that is not a signed message for our topic. */
  async handle(raw: unknown): Promise<SesEventOutcome> {
    const topicArn = this.topicArn();
    if (!topicArn) throw new NotFoundException();
    const receipt = await this.gate.receive(raw, topicArn);
    if (receipt.kind !== 'notification') return { ok: true, handled: receipt.kind };

    let event: SesEvent;
    try {
      event = JSON.parse(receipt.message.Message) as SesEvent;
    } catch {
      return { ok: true, handled: 'ignored' };
    }
    const handled = await TenantContext.runWithSystemAccess(() => this.apply(event));
    return { ok: true, handled };
  }

  private async apply(event: SesEvent): Promise<string> {
    const type = String(event.eventType ?? event.notificationType ?? '');
    const providerMessageId = event.mail?.messageId;
    if (!providerMessageId) return 'ignored';
    const tagged = event.mail?.tags?.company?.[0];
    const kind = event.mail?.tags?.kind?.[0];
    // A campaign email belongs to the Control Center's campaigns alone: it never touches a workspace's health,
    // the platform's suppression of other mail beyond a real bounce, or anyone's other email choices.
    if (kind === 'marketing') return this.applyMarketing(type, event, providerMessageId);
    // A workspace's health is only touched by its own mail, whatever else the message carries.
    const workspaceMail = kind ? WORKSPACE_KINDS.has(kind) : Boolean(tagged);
    const companyId = workspaceMail && tagged && UUID.test(tagged) ? tagged : null;
    // Only platform mail says anything about the platform's own sending reputation.
    const platformMail = !workspaceMail && (!kind || PLATFORM_KINDS.has(kind));
    const day = workspaceMailDay(event.mail?.timestamp ? new Date(event.mail.timestamp) : new Date());
    const recipients = (count: number | undefined) => Math.max(count ?? 0, 1);

    switch (type) {
      case 'Send': {
        if (companyId) await this.workspaceMail.addStats(companyId, day, { sent: recipients(event.mail?.destination?.length) });
        return 'send';
      }
      case 'Delivery': {
        const now = new Date();
        await this.prisma.documentEmailOutbox.updateMany({
          where: { providerMessageId, status: DocumentEmailStatus.SENT },
          data: { status: DocumentEmailStatus.DELIVERED, deliveredAt: now },
        });
        await this.prisma.systemEmailMessage.updateMany({
          where: { providerMessageId, status: SystemEmailStatus.SENT },
          data: { status: SystemEmailStatus.DELIVERED, deliveredAt: now },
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
        await this.prisma.systemEmailMessage.updateMany({
          where: { providerMessageId, status: { in: [SystemEmailStatus.SENT, SystemEmailStatus.DELIVERED] } },
          data: { status: SystemEmailStatus.BOUNCED, lastError: `Not delivered: ${detail}`, failureCode: 'PROVIDER_REJECTED' },
        });
        // Only an address that does not exist says something about the sender's list. A full
        // mailbox does not, and an address the provider already refuses was never tried.
        const counts = bounce.bounceType === 'Permanent' && !SUPPRESSED.has(String(bounce.bounceSubType));
        if (companyId && counts) {
          await this.workspaceMail.addStats(companyId, day, { bounced: recipients(bounce.bouncedRecipients?.length) });
          // The workspace's own list: its later mail to this address is refused, other workspaces' is not.
          for (const r of bounce.bouncedRecipients ?? []) {
            if (r.emailAddress) await recordWorkspaceSuppression(this.prisma, companyId, r.emailAddress, 'BOUNCE', r.diagnosticCode || detail, providerMessageId);
          }
          await this.pauseIfUnhealthy(companyId);
        }
        if (platformMail && counts) {
          this.logger.warn(`Platform mail bounced (${providerMessageId}): ${detail}`);
          // Email plan slice 7: the address gets no more platform mail except security mail.
          for (const r of bounce.bouncedRecipients ?? []) {
            if (r.emailAddress) await recordSuppression(this.prisma, r.emailAddress, 'BOUNCE', r.diagnosticCode || detail, providerMessageId);
          }
        }
        return 'bounce';
      }
      case 'Complaint': {
        await this.prisma.documentEmailOutbox.updateMany({
          where: { providerMessageId, status: { in: [DocumentEmailStatus.SENT, DocumentEmailStatus.DELIVERED] } },
          data: { status: DocumentEmailStatus.COMPLAINED, lastError: 'The recipient marked this email as spam.' },
        });
        await this.prisma.systemEmailMessage.updateMany({
          where: { providerMessageId, status: { in: [SystemEmailStatus.SENT, SystemEmailStatus.DELIVERED] } },
          data: { status: SystemEmailStatus.COMPLAINED, lastError: 'The recipient marked this email as spam.' },
        });
        if (companyId) {
          await this.workspaceMail.addStats(companyId, day, { complained: recipients(event.complaint?.complainedRecipients?.length) });
          for (const r of event.complaint?.complainedRecipients ?? []) {
            if (r.emailAddress) await recordWorkspaceSuppression(this.prisma, companyId, r.emailAddress, 'COMPLAINT', event.complaint?.complaintFeedbackType ?? null, providerMessageId);
          }
          await this.pauseIfUnhealthy(companyId);
        } else if (platformMail) {
          this.logger.warn(`Platform mail marked as spam (${providerMessageId})`);
          // A complaint stops all but security mail, and counts as unsubscribing from product tips.
          for (const r of event.complaint?.complainedRecipients ?? []) {
            if (!r.emailAddress) continue;
            await recordSuppression(this.prisma, r.emailAddress, 'COMPLAINT', event.complaint?.complaintFeedbackType ?? null, providerMessageId);
            await this.prisma.user
              .updateMany({ where: { email: r.emailAddress.trim().toLowerCase() }, data: { productTipsOptIn: false, productTipsUpdatedAt: new Date() } })
              .catch(() => undefined);
          }
        }
        return 'complaint';
      }
      case 'Reject': {
        await this.prisma.documentEmailOutbox.updateMany({
          where: { providerMessageId, status: DocumentEmailStatus.SENT },
          data: { status: DocumentEmailStatus.FAILED, failureCode: 'PROVIDER_REJECTED', lastError: `Rejected by the mail provider: ${(event.reject?.reason ?? 'unknown').slice(0, 200)}` },
        });
        await this.prisma.systemEmailMessage.updateMany({
          where: { providerMessageId, status: SystemEmailStatus.SENT },
          data: { status: SystemEmailStatus.FAILED, failureCode: 'PROVIDER_REJECTED', lastError: `Rejected by the mail provider: ${(event.reject?.reason ?? 'unknown').slice(0, 200)}` },
        });
        return 'reject';
      }
      default:
        return 'ignored';
    }
  }

  /**
   * What happened to a campaign email. The recipient row is found by the `recipient` tag the sender put on it (the
   * provider's message id can arrive after the first event), then by the message id.
   *
   * - Delivery, bounce, complaint and reject update the recipient's status.
   * - A permanent bounce puts the address on the platform's suppression list, as for any platform mail.
   * - A spam complaint ends news and offers for that person and nothing else: their security, account and billing mail
   *   must keep reaching them, so it does NOT go on the suppression list.
   * - Opens and clicks are counted here only. (Mail apps that preload images make opens approximate.)
   */
  private async applyMarketing(type: string, event: SesEvent, providerMessageId: string): Promise<string> {
    const where = recipientLocator(event.mail?.tags?.recipient?.[0], providerMessageId);
    const now = new Date();

    switch (type) {
      case 'Send':
        return 'send';
      case 'Delivery':
        await recordRecipientDelivered(this.prisma, where, now);
        return 'delivery';
      case 'Bounce': {
        const bounce = event.bounce ?? {};
        const first = bounce.bouncedRecipients?.[0];
        const detail = (first?.diagnosticCode || bounce.bounceSubType || bounce.bounceType || 'not delivered').slice(0, 280);
        // A full mailbox is not a reason to stop: only an address that does not exist is.
        if (bounce.bounceType === 'Permanent' && !SUPPRESSED.has(String(bounce.bounceSubType))) {
          await recordRecipientBounced(this.prisma, where, detail);
          for (const r of bounce.bouncedRecipients ?? []) {
            if (r.emailAddress) await recordSuppression(this.prisma, r.emailAddress, 'BOUNCE', r.diagnosticCode || detail, providerMessageId);
          }
        }
        return 'bounce';
      }
      case 'Complaint':
        await recordRecipientComplained(this.prisma, where);
        for (const r of event.complaint?.complainedRecipients ?? []) {
          if (!r.emailAddress) continue;
          await this.prisma.user
            .updateMany({
              where: { email: r.emailAddress.trim().toLowerCase(), marketingOptIn: true },
              data: { marketingOptIn: false, marketingOptInAt: now, marketingOptInSource: 'complaint' },
            })
            .catch(() => undefined);
        }
        return 'complaint';
      case 'Reject':
        await recordRecipientRejected(this.prisma, where, (event.reject?.reason ?? 'unknown').slice(0, 200));
        return 'reject';
      case 'Open':
        await recordRecipientOpened(this.prisma, where, now);
        return 'open';
      case 'Click':
        await recordRecipientClicked(this.prisma, where, now);
        return 'click';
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
