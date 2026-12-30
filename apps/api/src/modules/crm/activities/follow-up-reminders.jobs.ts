import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { CrmStatusKind } from '@prisma/client';
import type { Queue } from 'bullmq';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';

export const FOLLOW_UP_QUEUE = 'crm-follow-ups';
const JOB_ID = 'crm-follow-ups-minute';
const EVERY = 60_000;
/** A reminder that is later than this is not sent any more: My day shows it as late. */
const TOO_LATE = 24 * 3_600_000;

@Injectable()
export class FollowUpScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(FollowUpScheduler.name);

  constructor(@InjectQueue(FOLLOW_UP_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: EVERY }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 10 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`Reminders of follow-ups were not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Injectable()
export class FollowUpReminders {
  private readonly logger = new Logger(FollowUpReminders.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
  ) {}

  /** Tells the owners of leads whose follow-up is due. Each follow-up once: the mark and the notice are one transaction. */
  async run(now = new Date()): Promise<number> {
    const due = { type: 'FOLLOW_UP' as const, doneAt: null, remindedAt: null, dueAt: { lte: now, gte: new Date(now.getTime() - TOO_LATE) } };
    const companies = await TenantContext.runWithSystemAccess(() => this.prisma.crmActivity.findMany({ where: due, distinct: ['companyId'], select: { companyId: true } }));
    let sent = 0;
    for (const { companyId } of companies) {
      try {
        sent += await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () => this.remind(companyId, due));
      } catch (error) {
        this.logger.error(`Reminders of company ${companyId} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return sent;
  }

  private async remind(companyId: string, due: object): Promise<number> {
    const rows = await this.prisma.crmActivity.findMany({ where: { companyId, ...due }, take: 500, select: { id: true, body: true, createdById: true, lead: { select: { id: true, ownerId: true, statusKind: true, contact: { select: { name: true } } } } } });
    let sent = 0;
    for (const { id, body, createdById, lead } of rows) {
      await this.prisma.$transaction(async (tx) => {
        const marked = await tx.crmActivity.updateMany({ where: { id, remindedAt: null }, data: { remindedAt: new Date() } });
        const userId = lead.ownerId ?? createdById;
        if (marked.count === 0 || !userId || lead.statusKind === CrmStatusKind.CLOSED) return;
        await this.outbox.emit(tx, { eventType: 'crm.follow-up-due', eventVersion: 1, aggregateType: 'crm_lead', aggregateId: lead.id, companyId, payload: { userId, leadId: lead.id, leadName: lead.contact.name, ...(body ? { note: body } : {}) } });
        sent += 1;
      });
    }
    return sent;
  }
}

@Processor(FOLLOW_UP_QUEUE)
export class FollowUpProcessor extends WorkerHost {
  constructor(private readonly reminders: FollowUpReminders) {
    super();
  }

  process() {
    // To find the companies. Each company's reminders run as that company.
    return TenantContext.runWithSystemAccess(() => this.reminders.run());
  }
}
