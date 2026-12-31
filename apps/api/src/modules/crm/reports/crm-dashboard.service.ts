import { Injectable } from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { LeadFilterDto } from '../leads/leads.dto';
import { calculated } from '../leads/calculated';
import { REF_TYPES, refNames } from '../leads/field-refs';
import { LEAD_ROW, LeadsService, leadJson } from '../leads/leads.service';

export const MOST_EXPORTED = 10_000;

@Injectable()
export class CrmDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly audit: AuditService,
  ) {}

  /** Where the leads this person may see stand today. The figures over time are reports (`crm-reports.service.ts`). */
  async dashboard(user: RequestUser) {
    const { where, setup } = await this.leads.where(user, { closed: true });
    const [byStatus, summary] = await Promise.all([
      this.prisma.crmLead.groupBy({ by: ['statusKey'], where, _count: { _all: true } }),
      this.leads.summary(user),
    ]);
    const statuses = setup.statuses.map((one) => ({ key: one.key, name: one.name, kind: one.kind, leads: byStatus.find((row) => row.statusKey === one.key)?._count._all ?? 0, active: one.active }));
    return { ...summary, statuses: statuses.filter((one) => one.leads > 0 || one.active).map(({ active: _active, ...one }) => one) };
  }

  /** The filtered list as rows for a file, newest first. Written to the audit trail. */
  async exportRows(user: RequestUser, filter: LeadFilterDto) {
    const { where, scope, setup, hidden } = await this.leads.where(user, filter);
    const asked = await this.leads.sorted(scope.companyId, where, setup, hidden, filter);
    const ids = asked && 'ids' in asked ? asked.ids.slice(0, MOST_EXPORTED) : null;
    // A hidden field has no column: an empty one would still tell its name.
    const fields = setup.fields.filter((one) => !hidden.has(one.key));
    const money = <T,>(cell: T) => (hidden.has('budget') ? [] : [cell]);
    const rows = await this.prisma.crmLead.findMany({ where: ids ? { AND: [where, { id: { in: ids } }] } : where, include: LEAD_ROW, orderBy: asked && 'orderBy' in asked ? asked.orderBy : [{ createdAt: 'desc' }, { id: 'desc' }], take: MOST_EXPORTED });
    if (ids) {
      const at = new Map(ids.map((id, index) => [id, index]));
      rows.sort((a, b) => at.get(a.id)! - at.get(b.id)!);
    }
    const name = (list: { key: string; name: string }[], key: string) => list.find((one) => one.key === key)?.name ?? key;
    const time = (date: Date | null) => date?.toISOString() ?? '';
    const refs = await refNames(this.prisma, setup, scope.companyId, rows.map((row) => leadJson(row, hidden).answers));
    await this.audit.logTenant(user, { action: AuditAction.EXPORT, entityType: 'crm_lead', metadata: { rows: rows.length } });
    return [
      ['Name', 'Company', 'Phone', 'Email', 'City', 'Needs', 'Quantity', ...money('Budget'), 'Needed by', 'Status', 'Source', 'Owner', 'Shop', 'Next follow-up', 'Added', ...fields.map((one) => one.label)],
      ...rows.map((row) => ({ ...leadJson(row, hidden), worked: calculated(setup, row, hidden) })).map((one) => [
        one.name, one.organisation, one.phone, one.email, one.city, one.need, one.quantity, ...money(one.budget), one.neededBy, name(setup.statuses, one.statusKey), name(setup.sources, one.sourceKey), one.owner?.name ?? '', one.shop?.name ?? '', time(one.nextFollowUpAt), time(one.createdAt),
        ...fields.map((field) => {
          const value = String((field.type === 'calculated' ? one.worked[field.key] : one.answers[field.key]) ?? '');
          // Of a person, a product or a file the file says the name, not the id.
          return (REF_TYPES as readonly string[]).includes(field.type) ? (refs.get(value)?.name ?? '') : value;
        }),
      ].map((cell) => cell ?? '')),
    ];
  }
}
