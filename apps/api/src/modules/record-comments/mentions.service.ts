import { BadRequestException, Injectable } from '@nestjs/common';
import type { CommentedRecordType, Prisma } from '@prisma/client';
import { OutboxService } from '../../common/event-platform/outbox.service';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { whoCanOpen } from '../crm/access/who-can-open';
import type { Assignee } from '../crm/leads/lead-assignment';
import { CrmSetupService } from '../crm/setup/crm-setup.service';

/** The people named in a comment, checked, and the record it is about. */
export type Mentioned = { userIds: string[]; record: { leadId: string } | { dealId: string }; name: string };

const MOST_TEXT = 300;

/** "@Arun" in a comment on a lead or a deal (#1171): that person gets a notice that opens the record. */
@Injectable()
export class CommentMentions {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly setups: CrmSetupService,
  ) {}

  /** Who can be named on this record: those who can open it, so that the notice does not lead to a closed door. */
  async people(companyId: string, type: CommentedRecordType, recordId: string): Promise<Assignee[]> {
    return type === 'LEAD' || type === 'DEAL' ? (await this.record(companyId, type, recordId)).people : [];
  }

  private async record(companyId: string, type: 'LEAD' | 'DEAL', recordId: string) {
    const select = { shopId: true, ownerId: true, contact: { select: { name: true } } } as const;
    const where = { id: recordId, companyId, deletedAt: null };
    const record = type === 'LEAD' ? await this.prisma.crmLead.findFirstOrThrow({ where, select }) : await this.prisma.crmDeal.findFirstOrThrow({ where, select });
    const { document } = await this.setups.live(companyId);
    return { name: record.contact.name, people: await whoCanOpen(this.prisma, companyId, record, document) };
  }

  /** Whether the writer may open the record was checked before. */
  async check(companyId: string, type: CommentedRecordType, recordId: string, userIds: string[]): Promise<Mentioned> {
    if (type !== 'LEAD' && type !== 'DEAL') throw new BadRequestException('Nobody can be named in a comment here');
    const { name, people } = await this.record(companyId, type, recordId);
    const able = new Set(people.map((one) => one.id));
    if (userIds.some((id) => !able.has(id))) throw new BadRequestException({ code: 'CANNOT_OPEN', message: `One of the people you named cannot open this ${type === 'LEAD' ? 'lead' : 'deal'}. Give them a task instead` });
    return { userIds: [...new Set(userIds)], record: type === 'LEAD' ? { leadId: recordId } : { dealId: recordId }, name };
  }

  /** In the transaction that keeps the comment: one that is sent twice is kept, and told, once. */
  async tell(tx: Prisma.TransactionClient, user: RequestUser, companyId: string, { userIds, record, name }: Mentioned, body: string): Promise<void> {
    const writer = await tx.user.findUnique({ where: { id: user.id }, select: { name: true, email: true } });
    const recordId = 'leadId' in record ? record.leadId : record.dealId;
    for (const userId of userIds) {
      if (userId === user.id) continue;
      await this.outbox.emit(tx, {
        eventType: 'crm.mentioned', eventVersion: 1, aggregateType: 'leadId' in record ? 'crm_lead' : 'crm_deal', aggregateId: recordId, companyId,
        payload: { userId, ...record, name, by: writer?.name ?? writer?.email ?? 'A colleague', text: body.length > MOST_TEXT ? `${body.slice(0, MOST_TEXT - 1)}…` : body },
      });
    }
  }
}
