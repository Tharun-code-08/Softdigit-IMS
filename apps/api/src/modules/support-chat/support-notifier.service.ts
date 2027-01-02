import { Injectable, Logger, Optional, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AlertType, NotificationModule, NotificationPriority, PlatformNotificationCategory, PlatformNotificationSeverity, SupportPriority } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { PushService } from '../notifications/push/push.service';
import { PlatformNotificationService } from '../platform-notifications/platform-notification.service';
import { supportConfig } from './support-config';

type ConversationRef = { id: string; companyId: string; priority: SupportPriority };

export const SUPPORT_REPLY_TITLE = 'SoftDigit support replied';

/** The assistant mostly answers while the person still looks at the chat: only who has gone by then is told. */
export const ASSISTANT_NOTICE_AFTER_MS = 60_000;

/**
 * Tells the platform admins a chat needs a person: an in-app notification (the Control Center bell) and an email
 * that holds a link only, never what the customer wrote. At most one per conversation every 15 minutes.
 */
@Injectable()
export class SupportNotifierService implements OnModuleDestroy {
  private readonly logger = new Logger(SupportNotifierService.name);
  private readonly waiting = new Set<NodeJS.Timeout>();

  constructor(
    private readonly notifications: PlatformNotificationService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly push?: PushService,
  ) {}

  onModuleDestroy(): void {
    for (const timer of this.waiting) clearTimeout(timer);
  }

  /**
   * Tells the customer that the assistant answered (`at`), with the same notification as for a person's reply, when they have not
   * seen it a minute later. A restart in that minute means no notification: the answer is in the chat all the same.
   */
  assistantReplied(conv: { id: string; companyId: string; userId: string }, at: Date): void {
    const timer = setTimeout(() => {
      this.waiting.delete(timer);
      void this.tellUnlessSeen(conv, at);
    }, ASSISTANT_NOTICE_AFTER_MS);
    // It does not keep a server alive that is told to stop.
    timer.unref();
    this.waiting.add(timer);
  }

  private async tellUnlessSeen(conv: { id: string; companyId: string; userId: string }, at: Date): Promise<void> {
    try {
      const now = await TenantContext.runWithSystemAccess(async () => this.prisma.supportConversation.findUnique({ where: { id: conv.id }, select: { customerReadAt: true } }));
      if (now && (now.customerReadAt === null || now.customerReadAt < at)) await this.customerReplied(conv);
    } catch (error) {
      this.logger.warn(`Could not look whether a support chat was read: ${(error as Error).message}`);
    }
  }

  /**
   * Tells the customer a person replied: one notification in their workspace (the bell on the web, the inbox and a
   * push on the phone), pointing at `/support`. It holds a fixed phrase only, never the reply, and the push shows the
   * same phrase on the lock screen. While an earlier one for this chat is unread, no new one is made, so a run of
   * replies is one push. Reading the chat on any device marks it read (SupportChatService.markRead). Never throws.
   */
  async customerReplied(conv: { id: string; companyId: string; userId: string }): Promise<void> {
    try {
      const created = await TenantContext.runWithSystemAccess(async () => {
        const unread = await this.prisma.notification.findFirst({
          where: { userId: conv.userId, companyId: conv.companyId, type: AlertType.SUPPORT_REPLY, referenceId: conv.id, isRead: false },
          select: { id: true },
        });
        if (unread) return null;
        return this.prisma.notification.create({
          data: {
            userId: conv.userId,
            companyId: conv.companyId,
            title: SUPPORT_REPLY_TITLE,
            message: 'Open Support to read it.',
            type: AlertType.SUPPORT_REPLY,
            priority: NotificationPriority.NORMAL,
            module: NotificationModule.SYSTEM,
            referenceType: 'SupportConversation',
            referenceId: conv.id,
            deepLink: '/support',
            expiresAt: new Date(Date.now() + 7 * 86_400_000),
          },
          select: { id: true },
        });
      });
      if (created) await this.push?.queueFor([created.id]);
    } catch (error) {
      this.logger.warn(`Reply notification for a support chat was not sent: ${(error as Error).message}`);
    }
  }

  async handover(conv: ConversationRef, reason: string, ticket?: { ref: string; team: string | null }): Promise<void> {
    await this.send(conv, {
      key: 'support:handover',
      title: 'A support chat needs a person',
      lead: `waiting for a reply (${reason})${ticket ? ` — ${ticket.team ?? 'routed'} ticket ${ticket.ref}` : ''}.`,
      dedupeHours: 0.25,
    });
  }

  async overdue(conv: ConversationRef): Promise<void> {
    await this.send(conv, { key: 'support:overdue', title: 'A support chat is overdue', lead: 'still waiting for a first reply.', dedupeHours: 24 });
  }

  /** Tells the admins a pattern is spreading across companies: not one customer's complaint. */
  async incident(conv: ConversationRef, ticketCount: number, companies: number, signature: string): Promise<void> {
    await this.send(conv, {
      key: 'support:incident',
      title: 'Several customers report the same problem',
      lead: `${ticketCount} tickets across ${companies} companies describe: ${signature.slice(0, 140)}. Consider whether this is platform-wide.`,
      dedupeHours: 1,
    });
  }

  /** Tells the admins (and the holder through the same channel) that a held chat has been silent for a while. */
  async agentIdle(conv: ConversationRef, heldForMinutes: number): Promise<void> {
    const quietly = heldForMinutes >= 60 ? `${Math.round(heldForMinutes / 60)} h` : `${heldForMinutes} min`;
    await this.send(conv, {
      key: 'support:agent-idle',
      title: 'A chat you hold is waiting on you',
      lead: `held quiet for ${quietly}; the customer is still waiting for a reply.`,
      dedupeHours: 8,
    });
  }

  private async send(conv: ConversationRef, args: { key: string; title: string; lead: string; dedupeHours: number }): Promise<void> {
    try {
      const company = await TenantContext.runWithSystemAccess(() =>
        this.prisma.company.findUnique({ where: { id: conv.companyId }, select: { companyName: true } }),
      );
      const { adminUrl } = supportConfig(this.config);
      const where = adminUrl ? `Open it: ${adminUrl}/support/${conv.id}` : 'Open Support in the SoftDigit Control Center to reply.';
      await this.notifications.dispatch({
        category: PlatformNotificationCategory.SUPPORT,
        severity: conv.priority === SupportPriority.URGENT || conv.priority === SupportPriority.HIGH ? PlatformNotificationSeverity.HIGH : PlatformNotificationSeverity.WARNING,
        notificationKey: args.key,
        referenceType: 'SupportConversation',
        referenceId: conv.id,
        companyId: conv.companyId,
        title: args.title,
        message: `${company?.companyName ?? 'A customer'}: ${args.lead} ${where}`,
        dedupeHours: args.dedupeHours,
        emailImmediate: true,
      });
    } catch (err) {
      // A failed alert never breaks the chat; the inbox still shows the conversation.
      this.logger.warn(`Support alert not sent for conversation ${conv.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
