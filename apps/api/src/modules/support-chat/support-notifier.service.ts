import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PlatformNotificationCategory, PlatformNotificationSeverity, SupportPriority } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { PlatformNotificationService } from '../platform-notifications/platform-notification.service';
import { supportConfig } from './support-config';

type ConversationRef = { id: string; companyId: string; priority: SupportPriority };

/**
 * Tells the platform admins a chat needs a person: an in-app notification (the Control Center bell) and an email
 * that holds a link only, never what the customer wrote. At most one per conversation every 15 minutes.
 */
@Injectable()
export class SupportNotifierService {
  private readonly logger = new Logger(SupportNotifierService.name);

  constructor(
    private readonly notifications: PlatformNotificationService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async handover(conv: ConversationRef, reason: string): Promise<void> {
    await this.send(conv, {
      key: 'support:handover',
      title: 'A support chat needs a person',
      lead: `waiting for a reply (${reason}).`,
      dedupeHours: 0.25,
    });
  }

  async overdue(conv: ConversationRef): Promise<void> {
    await this.send(conv, { key: 'support:overdue', title: 'A support chat is overdue', lead: 'still waiting for a first reply.', dedupeHours: 24 });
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
