import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { holders, type Assignee } from '../leads/lead-assignment';
import { CrmSetupService } from '../setup/crm-setup.service';

const late = (now: Date) => ({ state: { not: 'SOLVED' }, dueAt: { lt: now }, raisedAt: null }) satisfies Prisma.CrmComplaintWhereInput;
/** Managers of one shop who are told. */
const MOST_TOLD = 10;

/** Tells the managers of a shop about a ticket that was not solved in time (#1175). Once for each deadline: the mark and the notices are one transaction. */
@Injectable()
export class TicketDeadlines {
  private readonly logger = new Logger(TicketDeadlines.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
    private readonly modules: ModuleAccessService,
    private readonly outbox: OutboxService,
  ) {}

  async sweep(now = new Date()): Promise<void> {
    const companies = await TenantContext.runWithSystemAccess(async () => await this.prisma.crmComplaint.groupBy({ by: ['companyId'], where: late(now) }));
    for (const { companyId } of companies) await this.company(companyId, now);
  }

  async company(companyId: string, now = new Date()): Promise<void> {
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      try {
        const { document: setup } = await this.setups.live(companyId);
        if (!setup.features.care || !setup.features.serviceDesk || !(await this.modules.isEnabled(companyId, null, 'crm'))) return;
        const rows = await this.prisma.crmComplaint.findMany({ where: { companyId, ...late(now) }, orderBy: [{ dueAt: 'asc' }, { id: 'asc' }], take: 200, include: { customer: { select: { customerName: true } }, contact: { select: { name: true } } } });
        const names = new Map((await this.prisma.user.findMany({ where: { id: { in: rows.flatMap((row) => row.ownerId ?? []) } }, select: { id: true, name: true, email: true } })).map((one) => [one.id, one.name || one.email]));
        const managers = new Map<string, Assignee[]>();
        for (const row of rows) {
          if (!managers.has(row.shopId)) managers.set(row.shopId, await holders(this.prisma, companyId, row.shopId, 'crm_lead:manage'));
          await this.prisma.$transaction(async (tx) => {
            // Solved, moved or raised a moment ago: then there is nothing to say.
            if ((await tx.crmComplaint.updateMany({ where: { id: row.id, ...late(now) }, data: { raisedAt: now } })).count === 0) return;
            const owner = row.ownerId ? names.get(row.ownerId) : undefined;
            for (const { id: userId } of managers.get(row.shopId)!.slice(0, MOST_TOLD)) {
              await this.outbox.emit(tx, {
                eventType: 'crm.ticket-late', eventVersion: 1, aggregateType: 'crm_complaint', aggregateId: row.id, companyId,
                payload: { userId, ticketId: row.id, ...(row.number ? { number: row.number } : {}), name: row.customer?.customerName ?? row.contact?.name ?? 'somebody', ...(owner ? { owner } : {}), text: row.text.slice(0, 200) },
              });
            }
          });
        }
      } catch (error) {
        this.logger.error(`Late tickets of company ${companyId} were not raised: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }
}
