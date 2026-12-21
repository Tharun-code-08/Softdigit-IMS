import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SupportSender, SupportStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '@/common/queue/job-schedulers';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { SWEEP_LAST_RUN_KEY } from './support-admin.service';
import { raisePriority } from './support-state';
import { supportConfig } from './support-config';
import { SupportNotifierService } from './support-notifier.service';
import { SupportRoutingService } from './support-routing.service';
import { SupportIncidentService } from './support-incident.service';
import { SupportAssignmentService } from './support-assignment.service';
import { addEvent, addMessage, lockConversation, openTicket, SYSTEM_TEXT, ticketRefOf, transition } from './support-store';

export const SUPPORT_SWEEP_QUEUE = 'support-sweep';
export const SUPPORT_SWEEP_JOB_ID = 'support-sweep';
const BATCH = 200;

/**
 * The admin a fresh hand-over goes to, when automatic assignment is on: the least busy. Ties (and fresh starts) go to
 * the stable alphabetical first, so the same roster always answers the same way. Pure, for the tests.
 */
export function leastLoaded(workload: Array<{ id: string; open: number }>): string | null {
  const best = workload.reduce<{ id: string; open: number } | null>(
    (winner, current) => (!winner || current.open < winner.open || (current.open === winner.open && current.id < winner.id) ? current : winner),
    null,
  );
  return best?.id ?? null;
}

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

export type SweepResult = { stuck: number; overdue: number; closed: number; purged: number; agentIdle: number; released: number; incidentsOpened: number };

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
    private readonly routing: SupportRoutingService,
    private readonly incidents: SupportIncidentService,
    private readonly assignment: SupportAssignmentService,
  ) {
    super();
  }

  process(_job: Job) {
    return this.sweep();
  }

  async sweep(now = new Date()): Promise<SweepResult> {
    return TenantContext.runWithSystemAccess(async () => {
      const result: SweepResult = { stuck: await this.stuck(now), overdue: await this.overdue(now), closed: await this.close(now), purged: await this.purge(now), agentIdle: await this.agentIdle(now), released: await this.release(now), incidentsOpened: await this.incidents.detect(now) };
      await this.prisma.systemSetting.upsert({
        where: { key: SWEEP_LAST_RUN_KEY },
        create: { key: SWEEP_LAST_RUN_KEY, value: now.toISOString() },
        update: { value: now.toISOString() },
      });
      if (result.stuck || result.overdue || result.closed || result.purged || result.agentIdle || result.released || result.incidentsOpened) this.logger.log(`Support sweep: ${JSON.stringify(result)}`);
      return result;
    });
  }

  private async stuck(now: Date): Promise<number> {
    const cfg = supportConfig(this.config);
    const before = new Date(now.getTime() - cfg.stuckSeconds * 1000);
    const candidates = await this.prisma.supportConversation.findMany({ where: { status: SupportStatus.BOT, lastMessageAt: { lt: before } }, select: { id: true }, take: BATCH });
    let moved = 0;
    for (const { id } of candidates) {
      // Routing first (a cached read): the transaction below only writes.
      const route = await this.routing.route({ category: null, reason: 'The assistant did not answer in time' });
      const conv = await this.prisma.$transaction(async (tx) => {
        const locked = await lockConversation(tx, id);
        if (locked.status !== SupportStatus.BOT) return null;
        const last = await tx.supportMessage.findFirst({ where: { conversationId: id }, orderBy: { createdAt: 'desc' }, select: { sender: true } });
        if (last?.sender !== SupportSender.USER) return null;
        const next = await transition(tx, locked, SupportStatus.WAITING_HUMAN, 'system', null, cfg, {}, { reason: 'bot_no_reply' }, now);
        const ticket = await openTicket(tx, next, {
          teamId: route.team?.id ?? null,
          category: next.category,
          reason: 'The assistant did not answer in time (its reply was cut short)',
          priority: route.priority,
        }, now);
        await addMessage(tx, next, { sender: SupportSender.SYSTEM, body: SYSTEM_TEXT.botSlow + ' ' + SYSTEM_TEXT.ticket(ticketRefOf(ticket.seq), route.team?.name ?? null) }, now);
        return next;
      });
      if (conv) {
        moved++;
        const ticket = await this.prisma.supportEscalation.findFirst({ where: { conversationId: id }, orderBy: { seq: 'desc' }, select: { seq: true } });
        await this.notifier.handover(conv, 'the bot did not answer', ticket ? { ref: ticketRefOf(ticket.seq), team: route.team?.name ?? null } : undefined);
        await this.assignment.onHandover(conv);
      }
    }
    return moved;
  }

  private async overdue(now: Date): Promise<number> {
    // First notice: the chat passed its first-response time without a person's reply.
    const rows = await this.prisma.supportConversation.findMany({
      where: { status: SupportStatus.WAITING_HUMAN, firstHumanResponseAt: null, firstResponseDueAt: { lt: now }, overdueNotifiedAt: null },
      select: { id: true, companyId: true, priority: true },
      take: BATCH,
    });
    for (const row of rows) {
      await this.notifier.overdue(row);
      await this.prisma.supportConversation.update({ where: { id: row.id }, data: { overdueNotifiedAt: now } });
    }
    // Later notices, on a slower clock: the same hand-over is still waiting, and the queue needs to feel it.
    const cfg = supportConfig(this.config);
    const since = new Date(now.getTime() - cfg.overdueRealertHours * 3_600_000);
    const repeatRows = await this.prisma.supportConversation.findMany({
      where: { status: SupportStatus.WAITING_HUMAN, firstHumanResponseAt: null, firstResponseDueAt: { lt: now }, overdueNotifiedAt: { lte: since, not: null } },
      select: { id: true, companyId: true, priority: true, overdueNotifiedAt: true },
      take: BATCH,
    });
    for (const row of repeatRows) {
      await this.notifier.overdue(row);
      await this.prisma.supportConversation.update({ where: { id: row.id }, data: { overdueNotifiedAt: now, priority: raisePriority(row.priority) } });
    }
    return rows.length + repeatRows.length;
  }

  /**
   * A held chat: the admin who claimed it has not replied for a while. The first window warns them; a second, longer
   * window of silence releases the chat back to the queue (with a fresh ticket), so the customer's wait is not lost
   * inside one person's absence. A reply by the agent clears the clock (the status leaves HUMAN).
   */
  private async agentIdle(now: Date): Promise<number> {
    const cfg = supportConfig(this.config);
    const warned = new Date(now.getTime() - cfg.agentTimeoutMinutes * 60_000);
    const rows = await this.prisma.supportConversation.findMany({
      where: { status: SupportStatus.HUMAN, lastMessageAt: { lt: warned }, idleNotifiedAt: null },
      select: { id: true, companyId: true, priority: true },
      take: BATCH,
    });
    for (const row of rows) {
      await this.notifier.agentIdle(row, cfg.agentTimeoutMinutes);
      await this.prisma.supportConversation.update({ where: { id: row.id }, data: { idleNotifiedAt: now } });
    }
    return rows.length;
  }

  /** The release half of the idle-agent recovery: warned, still silent, and now back to the queue. */
  private async release(now: Date): Promise<number> {
    const cfg = supportConfig(this.config);
    const silence = new Date(now.getTime() - cfg.agentReleaseMinutes * 60_000);
    const candidates = await this.prisma.supportConversation.findMany({
      where: { status: SupportStatus.HUMAN, lastMessageAt: { lt: silence }, idleNotifiedAt: { not: null } },
      select: { id: true, companyId: true, teamId: true, category: true },
      take: BATCH,
    });
    let moved = 0;
    for (const { id } of candidates) {
      const conv = await this.prisma.$transaction(async (tx) => {
        const locked = await lockConversation(tx, id);
        if (locked.status !== SupportStatus.HUMAN || !locked.idleNotifiedAt) return null;
        const next = await transition(tx, locked, SupportStatus.WAITING_HUMAN, 'system', null, cfg, { assignee: { disconnect: true } }, { reason: 'agent_unresponsive' }, now);
        const ticket = await openTicket(tx, next, {
          teamId: next.teamId,
          category: next.category,
          reason: 'The agent who took the chat went silent; it is back in the queue',
          priority: next.priority,
        }, now);
        await addMessage(tx, next, { sender: SupportSender.SYSTEM, body: `${SYSTEM_TEXT.agentReleased} Request ID: ${ticketRefOf(ticket.seq)}.` }, now);
        return next;
      });
      if (conv) {
        moved++;
        await this.notifier.handover(conv, 'an agent went silent and the chat was released');
      }
    }
    return moved;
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
