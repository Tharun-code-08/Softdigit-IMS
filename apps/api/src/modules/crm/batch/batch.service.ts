import { ForbiddenException, HttpException, Injectable, Logger } from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { binned, visibleDeals, visibleLeads } from '../access/crm-access';
import { unheard } from '../automations/automation-origin';
import { BinService } from '../bin/bin.service';
import { DealsService } from '../deals/deals.service';
import { LeadsService } from '../leads/leads.service';
import type { ManyDealsDto, ManyLeadsDto } from './batch.dto';

export type BatchResult = { done: number; skipped: { id: string; name: string | null; reason: string }[] };

/** A request is not kept longer than this: what is left is named, and can be sent again. */
const MOST_MS = 45_000;
const NOT_REACHED = 'There was no time left for this one. Do the same again';

/**
 * One action on many records (#1171). Each goes through the same door as by itself, in a step of its own, so no rule is
 * skipped and nothing else waits for a long lock. One that is refused is named and does not stop the others. Doing the
 * same again changes nothing twice. No automation starts from it.
 */
@Injectable()
export class BatchService {
  private readonly logger = new Logger(BatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly deals: DealsService,
    private readonly bin: BinService,
    private readonly audit: AuditService,
  ) {}

  async manyLeads(user: RequestUser, dto: ManyLeadsDto): Promise<BatchResult> {
    assertMayDelete(user, dto.action);
    const opened = await this.leads.open(user);
    const rows = await this.prisma.crmLead.findMany({ where: { AND: [dto.action === 'restore' ? binned(opened.scope) : visibleLeads(opened.scope), { id: { in: dto.ids } }] }, select: { id: true, contactId: true, contact: { select: { name: true } } } });
    const given: string[] = [];
    const result = await this.each(dto.ids, new Map(rows.map((row) => [row.id, row.contact.name])), async (id) => {
      if (dto.action === 'give') {
        if (await this.leads.giveOne(opened, id, dto.ownerId ?? null, true)) given.push(id);
      } else if (dto.action === 'status') await this.leads.setStatusOne(opened, id, { statusKey: dto.statusKey!, reason: dto.reason });
      else if (dto.action === 'delete') await this.bin.leadIn(opened, id, dto.withDeals === true);
      else if (dto.action === 'restore') await this.bin.leadOut(opened, id);
      else await this.leads.labelOne(opened, id, { label: dto.label!, off: dto.action === 'unlabel' });
    });
    // One notice for all of them.
    const first = rows.find((row) => row.id === given[0]);
    if (first && dto.ownerId && dto.ownerId !== user.id) await this.prisma.$transaction((tx) => this.leads.tellOwner(tx, opened.scope.companyId, dto.ownerId!, given.length, first.id, first.contactId));
    await this.note(user, 'crm_lead', dto, result);
    return result;
  }

  async manyDeals(user: RequestUser, dto: ManyDealsDto): Promise<BatchResult> {
    assertMayDelete(user, dto.action);
    const opened = await this.leads.open(user);
    const rows = await this.prisma.crmDeal.findMany({ where: { AND: [dto.action === 'restore' ? binned(opened.scope) : visibleDeals(opened.scope), { id: { in: dto.ids } }] }, select: { id: true, title: true } });
    const result = await this.each(dto.ids, new Map(rows.map((row) => [row.id, row.title])), (id) =>
      dto.action === 'give' ? this.deals.giveOne(opened, id, dto.ownerId ?? null) : dto.action === 'restore' ? this.bin.dealOut(opened, id) : this.bin.dealIn(opened, id));
    await this.note(user, 'crm_deal', dto, result);
    return result;
  }

  private async each(ids: string[], names: ReadonlyMap<string, string>, work: (id: string) => Promise<void>): Promise<BatchResult> {
    const until = Date.now() + MOST_MS;
    const result: BatchResult = { done: 0, skipped: [] };
    await unheard.run(true, async () => {
      for (const id of ids) {
        const skip = (reason: string) => result.skipped.push({ id, name: names.get(id) ?? null, reason });
        if (Date.now() > until) {
          skip(NOT_REACHED);
          continue;
        }
        try {
          await work(id);
          result.done += 1;
        } catch (error) {
          if (!(error instanceof HttpException)) this.logger.error(`One of many, ${id}: ${error instanceof Error ? error.message : String(error)}`);
          skip(error instanceof HttpException ? wordsOf(error) : 'Something went wrong with this one. Try it again');
        }
      }
    });
    return result;
  }

  private async note(user: RequestUser, entityType: string, dto: ManyLeadsDto | ManyDealsDto, { done, skipped }: BatchResult): Promise<void> {
    if (done === 0) return;
    const left = new Set(skipped.map((one) => one.id));
    const ids = dto.ids.filter((id) => !left.has(id));
    await this.audit.logTenant(user, { action: dto.action === 'delete' ? AuditAction.DELETE : AuditAction.UPDATE, entityType, entityId: ids[0]!, metadata: { many: dto.action, done, ids } });
  }
}

/** The route asks for the right to write; deleting and restoring ask for more, as they do for one. Which shops it holds for is checked record by record. */
function assertMayDelete(user: RequestUser, action: string): void {
  if ((action === 'delete' || action === 'restore') && !holdsPermission(user.permissions, 'crm_lead:manage')) throw new ForbiddenException('Only a manager deletes and restores leads and deals');
}

/** What a single change would have answered. */
function wordsOf(error: HttpException): string {
  const body = error.getResponse();
  const message = typeof body === 'string' ? body : (body as { message?: unknown }).message;
  return typeof message === 'string' ? message : error.message;
}
