import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { CrmStatusKind } from '@prisma/client';
import type { Queue } from 'bullmq';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { assignees } from '../leads/lead-assignment';
import { MeetingInvites } from '../meetings/meeting-invites.service';
import { momentText } from '../meetings/meeting-store';
import { companyTimeZone } from '../../../common/utils/tenant-today';

export const FOLLOW_UP_QUEUE = 'crm-follow-ups';
const JOB_ID = 'crm-follow-ups-minute';
const EVERY = 60_000;
/** A reminder that is later than this is not sent any more: My day shows it as late. */
const TOO_LATE = 24 * 3_600_000;
/** So long before a meeting everybody of the shop who comes is reminded. */
export const BEFORE_MEETING = 30 * 60_000;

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

  /** Tells the owners of leads whose follow-up is due, whoever has a task to do, and whoever has a meeting soon. Each once: the mark and the notice are one transaction. */
  async run(now = new Date()): Promise<number> {
    const due = { type: 'FOLLOW_UP' as const, doneAt: null, remindedAt: null, dueAt: { lte: now, gte: new Date(now.getTime() - TOO_LATE) }, lead: { deletedAt: null } };
    const tasks = { doneAt: null, remindedAt: null, dueAt: due.dueAt, AND: [{ OR: [{ leadId: null }, { lead: { deletedAt: null } }] }, { OR: [{ dealId: null }, { deal: { deletedAt: null } }] }] };
    const meetings = { state: 'PLANNED', remindedAt: null, startsAt: { gt: now, lte: new Date(now.getTime() + BEFORE_MEETING) }, AND: tasks.AND };
    const companies = await TenantContext.runWithSystemAccess(async () => {
      const found = await Promise.all([this.prisma.crmActivity.findMany({ where: due, distinct: ['companyId'], select: { companyId: true } }), this.prisma.crmTask.findMany({ where: tasks, distinct: ['companyId'], select: { companyId: true } }), this.prisma.crmMeeting.findMany({ where: meetings, distinct: ['companyId'], select: { companyId: true } })]);
      return [...new Set(found.flat().map((one) => one.companyId))];
    });
    let sent = 0;
    for (const companyId of companies) {
      try {
        sent += await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => (await this.remind(companyId, due)) + (await this.remindOfTasks(companyId, tasks)) + (await this.remindOfMeetings(companyId, meetings)));
      } catch (error) {
        this.logger.error(`Reminders of company ${companyId} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return sent;
  }

  private async remindOfTasks(companyId: string, due: object): Promise<number> {
    const rows = await this.prisma.crmTask.findMany({ where: { companyId, ...due }, take: 500, select: { id: true, title: true, note: true, assigneeId: true, shopId: true } });
    const worksIn = this.workers(companyId);
    let sent = 0;
    for (const { id, title, note, assigneeId, shopId } of rows) {
      const tell = assigneeId !== null && (await worksIn(assigneeId, shopId));
      await this.prisma.$transaction(async (tx) => {
        const marked = await tx.crmTask.updateMany({ where: { id, remindedAt: null, doneAt: null }, data: { remindedAt: new Date() } });
        if (marked.count === 0 || !tell) return;
        await this.outbox.emit(tx, { eventType: 'crm.task-due', eventVersion: 1, aggregateType: 'crm_task', aggregateId: id, companyId, payload: { userId: assigneeId, taskId: id, title, ...(note ? { note } : {}) } });
        sent += 1;
      });
    }
    return sent;
  }

  private async remindOfMeetings(companyId: string, soon: object): Promise<number> {
    const rows = await this.prisma.crmMeeting.findMany({ where: { companyId, ...soon }, take: 500, select: { id: true, title: true, startsAt: true, place: true, shopId: true, hostId: true, people: { where: { userId: { not: null }, removedAt: null }, select: { userId: true } } } });
    if (rows.length === 0) return 0;
    const worksIn = this.workers(companyId);
    const timeZone = await companyTimeZone(this.prisma, companyId);
    let sent = 0;
    for (const { id, title, startsAt, place, shopId, hostId, people } of rows) {
      const tell: string[] = [];
      for (const userId of new Set([hostId, ...people.map((one) => one.userId)])) if (userId && (await worksIn(userId, shopId))) tell.push(userId);
      await this.prisma.$transaction(async (tx) => {
        const marked = await tx.crmMeeting.updateMany({ where: { id, remindedAt: null, state: 'PLANNED' }, data: { remindedAt: new Date() } });
        if (marked.count === 0) return;
        for (const userId of tell) await this.outbox.emit(tx, { eventType: 'crm.meeting-soon', eventVersion: 1, aggregateType: 'crm_meeting', aggregateId: id, companyId, payload: { userId, meetingId: id, title, when: momentText(startsAt, timeZone), ...(place ? { place } : {}) } });
        sent += tell.length;
      });
    }
    return sent;
  }

  /** Somebody who left the shop is not told about its work any more. */
  private workers(companyId: string): (userId: string, shopId: string) => Promise<boolean> {
    const able = new Map<string, Set<string>>();
    return async (userId, shopId) => {
      if (!able.has(shopId)) able.set(shopId, new Set((await assignees(this.prisma, companyId, shopId)).map((one) => one.id)));
      return able.get(shopId)!.has(userId);
    };
  }

  private async remind(companyId: string, due: object): Promise<number> {
    const rows = await this.prisma.crmActivity.findMany({ where: { companyId, ...due }, take: 500, select: { id: true, body: true, createdById: true, lead: { select: { id: true, ownerId: true, shopId: true, statusKind: true, contact: { select: { name: true } } } } } });
    const worksIn = this.workers(companyId);
    let sent = 0;
    for (const { id, body, createdById, lead } of rows) {
      const userId = lead.ownerId ?? createdById;
      const tell = userId !== null && lead.shopId !== null && lead.statusKind !== CrmStatusKind.CLOSED && (await worksIn(userId, lead.shopId));
      await this.prisma.$transaction(async (tx) => {
        const marked = await tx.crmActivity.updateMany({ where: { id, remindedAt: null }, data: { remindedAt: new Date() } });
        if (marked.count === 0 || !tell) return;
        await this.outbox.emit(tx, { eventType: 'crm.follow-up-due', eventVersion: 1, aggregateType: 'crm_lead', aggregateId: lead.id, companyId, payload: { userId, leadId: lead.id, leadName: lead.contact.name, ...(body ? { note: body } : {}) } });
        sent += 1;
      });
    }
    return sent;
  }
}

@Processor(FOLLOW_UP_QUEUE)
export class FollowUpProcessor extends WorkerHost {
  constructor(
    private readonly reminders: FollowUpReminders,
    private readonly invites: MeetingInvites,
  ) {
    super();
  }

  process() {
    // To find the companies. Each company's reminders run as that company.
    return TenantContext.runWithSystemAccess(async () => {
      const sent = await this.reminders.run();
      await this.invites.sweep();
      return sent;
    });
  }
}
