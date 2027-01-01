import { Injectable } from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { visibleLeads } from '../access/crm-access';
import type { DealListDto } from '../deals/deals.dto';
import { DealsService } from '../deals/deals.service';
import { LeadsService } from '../leads/leads.service';
import { MOST_EXPORTED } from './crm-dashboard.service';

type Row = (string | number | null)[];
const time = (date: Date | null) => date?.toISOString() ?? '';

/** The lists of deals and people as files (#1171): what the reader sees on the screen, written to the audit trail. */
@Injectable()
export class ListExportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly deals: DealsService,
    private readonly audit: AuditService,
  ) {}

  async dealRows(user: RequestUser, query: DealListDto): Promise<Row[]> {
    const { where, setup } = await this.deals.where(user, query);
    const rows = await this.prisma.crmDeal.findMany({
      where, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: MOST_EXPORTED,
      select: { title: true, pipelineKey: true, stageKey: true, value: true, expectedOn: true, lostReason: true, createdAt: true, closedAt: true, owner: { select: { name: true, email: true } }, shop: { select: { shopName: true } }, contact: { select: { name: true, phone: true, email: true, organisation: { select: { name: true } } } } },
    });
    await this.audit.logTenant(user, { action: AuditAction.EXPORT, entityType: 'crm_deal', metadata: { rows: rows.length } });
    const pipeline = (key: string) => setup.pipelines.find((one) => one.key === key);
    return [
      ['Deal', 'Person', 'Company', 'Phone', 'Email', 'Pipeline', 'Stage', 'Worth', 'Expected by', 'Lost because', 'Owner', 'Shop', 'Added', 'Closed'],
      ...rows.map((one) => [
        one.title, one.contact.name, one.contact.organisation?.name ?? '', one.contact.phone, one.contact.email, pipeline(one.pipelineKey)?.name ?? one.pipelineKey, pipeline(one.pipelineKey)?.stages.find((stage) => stage.key === one.stageKey)?.name ?? one.stageKey,
        one.value?.toString() ?? '', one.expectedOn?.toISOString().slice(0, 10) ?? '', setup.lostReasons.find((reason) => reason.key === one.lostReason)?.name ?? one.lostReason, one.owner ? (one.owner.name ?? one.owner.email) : '', one.shop.shopName, time(one.createdAt), time(one.closedAt),
      ]),
    ];
  }

  async peopleRows(user: RequestUser, q: string | undefined): Promise<Row[]> {
    const { scope } = await this.leads.open(user);
    const rows = await this.prisma.crmContact.findMany({
      where: this.leads.peopleWhere(scope, q), orderBy: [{ name: 'asc' }, { id: 'asc' }], take: MOST_EXPORTED,
      select: { name: true, phone: true, email: true, city: true, customerId: true, createdAt: true, organisation: { select: { name: true, gstin: true } }, shop: { select: { shopName: true } }, _count: { select: { leads: { where: visibleLeads(scope) } } } },
    });
    await this.audit.logTenant(user, { action: AuditAction.EXPORT, entityType: 'crm_contact', metadata: { rows: rows.length } });
    return [
      ['Name', 'Phone', 'Email', 'Company', 'GSTIN', 'City', 'Shop', 'Customer', 'Leads', 'Added'],
      ...rows.map((one) => [one.name, one.phone, one.email, one.organisation?.name ?? '', one.organisation?.gstin ?? '', one.city, one.shop?.shopName ?? '', one.customerId ? 'Yes' : 'No', one._count.leads, time(one.createdAt)]),
    ];
  }
}
