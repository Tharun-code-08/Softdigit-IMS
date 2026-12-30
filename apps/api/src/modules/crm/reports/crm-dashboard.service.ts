import { Injectable } from '@nestjs/common';
import { AuditAction, CrmStatusKind, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { LeadFilterDto } from '../leads/leads.dto';
import { LEAD_ROW, LeadsService, leadJson } from '../leads/leads.service';

const DAY = 86_400_000;
export const MOST_EXPORTED = 10_000;

@Injectable()
export class CrmDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly audit: AuditService,
  ) {}

  /** The first page of the CRM, for the last `days` days. Only leads this person may see are counted. */
  async dashboard(user: RequestUser, days = 30) {
    const { where, setup } = await this.leads.where(user, { closed: true });
    const from = new Date(Date.now() - days * DAY);
    const recent: Prisma.CrmLeadWhereInput = { AND: [where, { createdAt: { gte: from } }] };
    const earlier: Prisma.CrmLeadWhereInput = { AND: [where, { createdAt: { gte: new Date(from.getTime() - days * DAY), lt: from } }] };
    const kind = (base: Prisma.CrmLeadWhereInput, statusKind: CrmStatusKind) => this.prisma.crmLead.count({ where: { AND: [base, { statusKind }] } });
    const [added, addedBefore, converted, convertedBefore, byStatus, bySource, byOwner, wonBySource, wonByOwner, answered, summary] = await Promise.all([
      this.prisma.crmLead.count({ where: recent }),
      this.prisma.crmLead.count({ where: earlier }),
      kind(recent, 'CONVERTED'),
      kind(earlier, 'CONVERTED'),
      this.prisma.crmLead.groupBy({ by: ['statusKey'], where, _count: { _all: true } }),
      this.prisma.crmLead.groupBy({ by: ['sourceKey'], where: recent, _count: { _all: true } }),
      this.prisma.crmLead.groupBy({ by: ['ownerId'], where: recent, _count: { _all: true } }),
      this.prisma.crmLead.groupBy({ by: ['sourceKey'], where: { AND: [recent, { statusKind: 'CONVERTED' }] }, _count: { _all: true } }),
      this.prisma.crmLead.groupBy({ by: ['ownerId'], where: { AND: [recent, { statusKind: 'CONVERTED' }] }, _count: { _all: true } }),
      this.prisma.crmLead.findMany({ where: { AND: [recent, { firstContactAt: { not: null } }] }, select: { enquiryAt: true, firstContactAt: true }, take: MOST_EXPORTED }),
      this.leads.summary(user),
    ]);
    const count = <K extends string>(rows: ({ _count: { _all: number } } & Record<K, string | null>)[], key: K, value: string | null) => rows.find((row) => row[key] === value)?._count._all ?? 0;
    const people = new Map((await this.prisma.user.findMany({ where: { id: { in: byOwner.flatMap((row) => row.ownerId ?? []) } }, select: { id: true, name: true, email: true } })).map((one) => [one.id, one.name ?? one.email]));
    const waits = answered.map((one) => one.firstContactAt!.getTime() - one.enquiryAt.getTime());
    return {
      days,
      ...summary,
      added: { now: added, before: addedBefore },
      converted: { now: converted, before: convertedBefore },
      /** Converted of the leads added in the period, in percent. Null without leads. */
      conversionRate: added > 0 ? Math.round((converted / added) * 1000) / 10 : null,
      averageHoursToFirstContact: waits.length > 0 ? Math.round((waits.reduce((sum, one) => sum + one, 0) / waits.length / 3_600_000) * 10) / 10 : null,
      statuses: setup.statuses.map((one) => ({ key: one.key, name: one.name, kind: one.kind, leads: count(byStatus, 'statusKey', one.key) })).filter((one) => one.leads > 0 || setup.statuses.find((other) => other.key === one.key)!.active),
      sources: setup.sources.map((one) => ({ key: one.key, name: one.name, leads: count(bySource, 'sourceKey', one.key), converted: count(wonBySource, 'sourceKey', one.key) })).filter((one) => one.leads > 0),
      people: byOwner.map((row) => ({ id: row.ownerId, name: row.ownerId ? (people.get(row.ownerId) ?? 'Unknown') : 'Unassigned', leads: row._count._all, converted: count(wonByOwner, 'ownerId', row.ownerId) })).sort((a, b) => b.leads - a.leads),
    };
  }

  /** The filtered list as rows for a file, newest first. Written to the audit trail. */
  async exportRows(user: RequestUser, filter: LeadFilterDto) {
    const { where, setup } = await this.leads.where(user, filter);
    const rows = await this.prisma.crmLead.findMany({ where, include: LEAD_ROW, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: MOST_EXPORTED });
    const name = (list: { key: string; name: string }[], key: string) => list.find((one) => one.key === key)?.name ?? key;
    const time = (date: Date | null) => date?.toISOString() ?? '';
    await this.audit.logTenant(user, { action: AuditAction.EXPORT, entityType: 'crm_lead', metadata: { rows: rows.length } });
    return [
      ['Name', 'Company', 'Phone', 'Email', 'City', 'Needs', 'Quantity', 'Budget', 'Needed by', 'Status', 'Source', 'Owner', 'Shop', 'Next follow-up', 'Added', ...setup.fields.map((one) => one.label)],
      ...rows.map(leadJson).map((one) => [
        one.name, one.organisation, one.phone, one.email, one.city, one.need, one.quantity, one.budget, one.neededBy, name(setup.statuses, one.statusKey), name(setup.sources, one.sourceKey), one.owner?.name ?? '', one.shop?.name ?? '', time(one.nextFollowUpAt), time(one.createdAt),
        ...setup.fields.map((field) => String(one.answers[field.key] ?? '')),
      ].map((cell) => cell ?? '')),
    ];
  }
}
