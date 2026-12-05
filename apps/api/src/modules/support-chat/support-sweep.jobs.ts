import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SupportSender, SupportStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '@/common/queue/job-schedulers';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { SWEEP_LAST_RUN_KEY } from './support-admin.service';
import { supportConfig } from './support-config';
import { SupportNotifierService } from './support-notifier.service';
import { addEvent, addMessage, lockConversation, SYSTEM_TEXT, transition } from './support-store';

export const SUPPORT_SWEEP_QUEUE = 'support-sweep';
export const SUPPORT_SWEEP_JOB_ID = 'support-sweep';
const BATCH = 200;

/** Registers the sweep every 5 minutes. On unless SUPPORT_SWEEP_ENABLED is 'false'. */
@Injectable()
export class SupportSweepScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(SupportSweepScheduler.name);

  constructor(
    @InjectQueue(SUPPORT_SWEEP_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (String(this.config.get('SUPPORT_SWEEP_ENABLED') ?? '').trim().toLowerCase() === 'false') {
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      await removeStaleJobSchedulers(this.queue, [SUPPORT_SWEEP_JOB_ID]);
      await this.queue.upsertJobScheduler(
        SUPPORT_SWEEP_JOB_ID,
        { pattern: '*/5 * * * *' },
        { name: SUPPORT_SWEEP_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
    } catch (err) {
      this.logger.error(`Failed to register the support sweep: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

export type SweepResult = { stuck: number; overdue: number; closed: number; purged: number };

/**
 * Every 5 minutes:
 * - a customer message the bot never answered (the server restarted mid-reply) goes to a person;
 * - a hand-over past its first-response time alerts the admins once;
 * - a resolved chat past the reopen window closes;
 * - a closed chat older than the retention period loses its messages and notes (events and audit rows stay, no text).
 * It records when it last finished, which the inbox shows, so a stopped job is noticed.
 */
@Processor(SUPPORT_SWEEP_QUEUE)
export class SupportSweepProcessor extends WorkerHost {
  private readonly logger = new Logger(SupportSweepProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifier: SupportNotifierService,
  ) {
    super();
  }

  process(_job: Job) {
    return this.sweep();
  }

  async sweep(now = new Date()): Promise<SweepResult> {
    return TenantContext.runWithSystemAccess(async () => {
      const result: SweepResult = { stuck: await this.stuck(now), overdue: await this.overdue(now), closed: await this.close(now), purged: await this.purge(now) };
      await this.prisma.systemSetting.upsert({
        where: { key: SWEEP_LAST_RUN_KEY },
        create: { key: SWEEP_LAST_RUN_KEY, value: now.toISOString() },
        update: { value: now.toISOString() },
      });
      if (result.stuck || result.overdue || result.closed || result.purged) this.logger.log(`Support sweep: ${JSON.stringify(result)}`);
      return result;
    });
  }

  private async stuck(now: Date): Promise<number> {
    const cfg = supportConfig(this.config);
    const before = new Date(now.getTime() - cfg.stuckSeconds * 1000);
    const candidates = await this.prisma.supportConversation.findMany({ where: { status: SupportStatus.BOT, lastMessageAt: { lt: before } }, select: { id: true }, take: BATCH });
    let moved = 0;
    for (const { id } of candidates) {
      const conv = await this.prisma.$transaction(async (tx) => {
        const locked = await lockConversation(tx, id);
        if (locked.status !== SupportStatus.BOT) return null;
        const last = await tx.supportMessage.findFirst({ where: { conversationId: id }, orderBy: { createdAt: 'desc' }, select: { sender: true } });
        if (last?.sender !== SupportSender.USER) return null;
        const next = await transition(tx, locked, SupportStatus.WAITING_HUMAN, 'system', null, cfg, {}, { reason: 'bot_no_reply' }, now);
        await addMessage(tx, next, { sender: SupportSender.SYSTEM, body: SYSTEM_TEXT.botSlow }, now);
        return next;
      });
      if (conv) {
        moved++;
        await this.notifier.handover(conv, 'the bot did not answer');
      }
    }
    return moved;
  }

  private async overdue(now: Date): Promise<number> {
    const rows = await this.prisma.supportConversation.findMany({
      where: { status: SupportStatus.WAITING_HUMAN, firstHumanResponseAt: null, firstResponseDueAt: { lt: now }, overdueNotifiedAt: null },
      select: { id: true, companyId: true, priority: true },
      take: BATCH,
    });
    for (const row of rows) {
      await this.notifier.overdue(row);
      await this.prisma.supportConversation.update({ where: { id: row.id }, data: { overdueNotifiedAt: now } });
    }
    return rows.length;
  }

  private async close(now: Date): Promise<number> {
    const cfg = supportConfig(this.config);
    const before = new Date(now.getTime() - cfg.reopenDays * 86_400_000);
    const rows = await this.prisma.supportConversation.findMany({ where: { status: SupportStatus.RESOLVED, resolvedAt: { lt: before } }, select: { id: true }, take: BATCH });
    for (const { id } of rows) {
      await this.prisma.$transaction(async (tx) => {
        const locked = await lockConversation(tx, id);
        if (locked.status === SupportStatus.RESOLVED) await transition(tx, locked, SupportStatus.CLOSED, 'system', null, cfg, {}, { reason: 'reopen_window_passed' }, now);
      });
    }
    return rows.length;
  }

  private async purge(now: Date): Promise<number> {
    const cfg = supportConfig(this.config);
    const before = new Date(now.getTime() - cfg.retentionDays * 86_400_000);
    const rows = await this.prisma.supportConversation.findMany({
      where: { status: SupportStatus.CLOSED, purgedAt: null, lastMessageAt: { lt: before } },
      select: { id: true, companyId: true },
      take: BATCH,
    });
    for (const conv of rows) {
      await this.prisma.$transaction(async (tx) => {
        const messages = await tx.supportMessage.deleteMany({ where: { conversationId: conv.id } });
        const notes = await tx.supportNote.deleteMany({ where: { conversationId: conv.id } });
        await tx.supportConversation.update({ where: { id: conv.id }, data: { subject: null, ratingComment: null, purgedAt: now } });
        await addEvent(tx, conv, 'purged', null, { messages: messages.count, notes: notes.count, retentionDays: cfg.retentionDays });
      });
    }
    return rows.length;
  }
}
