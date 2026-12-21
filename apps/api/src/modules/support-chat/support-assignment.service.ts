import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SupportStatus } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { parsePlatformAdminEmailsFromConfig } from '../platform/platform-admin.util';
import { supportConfig } from './support-config';
import { leastLoaded } from './support-assignment.pick';

/** The statuses an assigned chat can sit in while it still counts against its holder's workload. */
const OPEN_FOR_HOLDER = [SupportStatus.WAITING_HUMAN, SupportStatus.HUMAN, SupportStatus.PENDING_CUSTOMER];

/**
 * Automatic first assignment, when the workspace turns it on (SUPPORT_AUTO_ASSIGN=true): a fresh hand-over is pointed
 * at the least busy platform admin, so a ticket is never orphaned in the queue while an agent with capacity exists.
 * It sets the assignee only — the chat still waits for someone to claim and reply, and nothing else about the flow
 * changes: an agent who is away still gets swept out by the idle-agent recovery.
 */
@Injectable()
export class SupportAssignmentService {
  private readonly logger = new Logger(SupportAssignmentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** Assigns the hand-over to the least busy admin. Returns the assignee, or null (off, nobody eligible, or taken). */
  async onHandover(conv: { id: string }): Promise<string | null> {
    if (!supportConfig(this.config).autoAssign) return null;
    try {
      return await TenantContext.runWithSystemAccess(() => this.assign(conv.id));
    } catch (err) {
      this.logger.warn(`Auto-assignment skipped for conversation ${conv.id}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  private async assign(id: string): Promise<string | null> {
    const emails = [...parsePlatformAdminEmailsFromConfig(this.config)];
    if (emails.length === 0) return null;
    const admins = await this.prisma.user.findMany({ where: { email: { in: emails, mode: 'insensitive' }, isActive: true, deletedAt: null }, select: { id: true } });
    if (admins.length === 0) return null;
    const ids = admins.map((admin) => admin.id);
    // The workload is each admin's own open chats; a hold the recovery is after does not count (it will be released).
    const counts = await this.prisma.supportConversation.groupBy({
      by: ['assigneeId'],
      where: { assigneeId: { in: ids }, status: { in: OPEN_FOR_HOLDER } },
      _count: { assigneeId: true },
    });
    const pick = leastLoaded(ids.map((id) => ({ id, open: counts.find((row) => row.assigneeId === id)?._count.assigneeId ?? 0 })));
    if (!pick) return null;
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM support_conversations WHERE id = ${id}::uuid FOR UPDATE`;
      const locked = await tx.supportConversation.findUnique({ where: { id }, select: { assigneeId: true, status: true } });
      if (!locked || locked.assigneeId || !OPEN_FOR_HOLDER.includes(locked.status as (typeof OPEN_FOR_HOLDER)[number])) return null;
      const updated = await tx.supportConversation.update({ where: { id }, data: { assigneeId: pick, version: { increment: 1 } } });
      await tx.supportEvent.create({ data: { conversationId: id, companyId: updated.companyId, type: 'assigned', actorId: null, data: { from: null, to: pick, reason: 'auto_assigned_least_busy' } } });
      return pick;
    });
  }
}
