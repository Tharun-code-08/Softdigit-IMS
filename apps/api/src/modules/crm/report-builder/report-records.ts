import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { startOfDayIn } from '../../../common/utils/business-date';
import type { PrismaService } from '../../../prisma/prisma.service';
import { type CrmScope, visibleDeals, visibleLeads, visibleTasks } from '../access/crm-access';
import type { Hidden } from '../access/hidden-fields';
import { refNames } from '../leads/field-refs';
import { LEAD_ROW, leadJson } from '../leads/leads.service';
import { assertFeature } from '../setup/crm-features';
import type { CrmSetup } from '../setup/crm-setup.schema';
import type { Definition } from './report-definition';
import { callRecord, campaignRecord, complaintRecord, type Dataset, dealRecord, leadDealRecord, leadRecord, type ReportRecord, taskRecord } from './report-fields';
import { LIMITS, timed } from './report-limits';

const DAY = 86_400_000;
const TOO_MANY = 'There are too many records for one report. Choose fewer days.';
const PERSON = { select: { name: true, email: true } } as const;
const CONTACT = { select: { name: true, organisation: { select: { name: true } } } } as const;
const SHOP = { select: { shopName: true } } as const;
const DEAL = { owner: PERSON, shop: SHOP, contact: CONTACT } satisfies Prisma.CrmDealInclude;
const NEWEST = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

/** Who reads, and over which days. Every list below starts from what this person may see on its own page. */
export type Reading = { prisma: PrismaService; scope: CrmScope; setup: CrmSetup; hidden: Hidden; timeZone: string; today: string; period: Definition['period']; days: { from: string; to: string } | null };

/** The rule of the page the records stand on. A report is no second way to what is switched off or not this person's. */
export function assertDataset(user: RequestUser, scope: CrmScope, setup: CrmSetup, dataset: Dataset): void {
  if (dataset === 'deals' || dataset === 'leads_deals') assertFeature(setup, 'deals');
  if (dataset !== 'campaigns' && dataset !== 'complaints') return;
  assertFeature(setup, dataset === 'campaigns' ? 'campaigns' : 'care');
  // Both name customers, as `CampaignsService` and `CareService` ask.
  if (user.apiKeyId || user.supportSessionId) throw new ForbiddenException('This is not for API keys or support access');
  if (!holdsPermission(user.permissions, 'shop:read')) throw new ForbiddenException('You may not see customers');
  if (dataset === 'campaigns' && !scope.company && scope.managedShopIds.length === 0) throw new ForbiddenException('You do not manage a shop');
}

/** The chosen days as the database can narrow them: instants of whole days for a time, dates for a date. */
function during<Where extends object>({ days, period, timeZone }: Reading, times: Record<string, string>, dates: Record<string, string> = {}): Where {
  const nothing = {} as Where;
  if (!days) return nothing;
  const next = new Date(Date.parse(days.to) + DAY).toISOString().slice(0, 10);
  if (times[period.field]) return { [times[period.field]!]: { gte: startOfDayIn(days.from, timeZone), lt: startOfDayIn(next, timeZone) } } as Where;
  return dates[period.field] ? ({ [dates[period.field]!]: { gte: new Date(days.from), lte: new Date(days.to) } } as Where) : nothing;
}

async function read<T>({ prisma }: Reading, find: (tx: Prisma.TransactionClient, take: number) => Promise<T[]>): Promise<T[]> {
  const rows = await timed(prisma, LIMITS.timeoutMs, (tx) => find(tx, LIMITS.records + 1));
  if (rows.length > LIMITS.records) throw new BadRequestException(TOO_MANY);
  return rows;
}

const LEAD_TIMES = { added: 'createdAt', converted: 'convertedAt', follow_up: 'nextFollowUpAt' };
const LEAD_DATES = { needed_by: 'neededBy' };

async function leads(of: Reading): Promise<ReportRecord[]> {
  const rows = await read(of, (tx, take) => tx.crmLead.findMany({ where: { AND: [visibleLeads(of.scope), during<Prisma.CrmLeadWhereInput>(of, LEAD_TIMES, LEAD_DATES)] }, include: LEAD_ROW, orderBy: NEWEST, take }));
  const refs = await refNames(of.prisma, of.setup, of.scope.companyId, rows.map((row) => leadJson(row, of.hidden).answers));
  return rows.map((row) => leadRecord(of.setup, row, of.hidden, refs, of.timeZone));
}

async function deals(of: Reading): Promise<ReportRecord[]> {
  const narrowed = during<Prisma.CrmDealWhereInput>(of, { added: 'createdAt', closed: 'closedAt' }, { expected: 'expectedOn' });
  const rows = await read(of, (tx, take) => tx.crmDeal.findMany({ where: { AND: [visibleDeals(of.scope), narrowed] }, include: DEAL, orderBy: NEWEST, take }));
  return rows.map((row) => dealRecord(of.setup, row, of.timeZone));
}

/** A line for each deal beside its lead, and one for a lead without any. Of the leads and of the deals only what the reader may see. */
async function leadsWithDeals(of: Reading): Promise<ReportRecord[]> {
  const ofDeal = during<Prisma.CrmDealWhereInput>(of, { deal_added: 'createdAt', deal_closed: 'closedAt' }, { deal_expected: 'expectedOn' });
  const narrowed: Prisma.CrmLeadWhereInput = Object.keys(ofDeal).length > 0 ? { deals: { some: { AND: [visibleDeals(of.scope), ofDeal] } } } : during<Prisma.CrmLeadWhereInput>(of, LEAD_TIMES, LEAD_DATES);
  const rows = await read(of, (tx, take) => tx.crmLead.findMany({ where: { AND: [visibleLeads(of.scope), narrowed] }, include: { ...LEAD_ROW, deals: { where: visibleDeals(of.scope), include: DEAL, orderBy: NEWEST } }, orderBy: NEWEST, take }));
  const refs = await refNames(of.prisma, of.setup, of.scope.companyId, rows.map((row) => leadJson(row, of.hidden).answers));
  const lines = rows.flatMap((row) => {
    const lead = leadRecord(of.setup, row, of.hidden, refs, of.timeZone);
    return (row.deals.length > 0 ? row.deals : [null]).map((deal) => leadDealRecord(lead, deal && dealRecord(of.setup, deal, of.timeZone), deal?.stageKind === 'WON'));
  });
  if (lines.length > LIMITS.records) throw new BadRequestException(TOO_MANY);
  return lines;
}

async function calls(of: Reading): Promise<ReportRecord[]> {
  const where: Prisma.CrmActivityWhereInput = { companyId: of.scope.companyId, type: 'CALL', lead: visibleLeads(of.scope), ...during<Prisma.CrmActivityWhereInput>(of, { called: 'createdAt' }) };
  const rows = await read(of, (tx, take) => tx.crmActivity.findMany({ where, include: { createdBy: PERSON, lead: { select: { sourceKey: true, statusKey: true, contact: CONTACT, owner: PERSON, shop: SHOP } } }, orderBy: NEWEST, take }));
  return rows.map((row) => callRecord(of.setup, row, of.timeZone));
}

/** What a task hangs on is not in it: a task can be given to somebody who may not see its lead. */
async function tasks(of: Reading): Promise<ReportRecord[]> {
  const narrowed = during<Prisma.CrmTaskWhereInput>(of, { due: 'dueAt', done: 'doneAt', added: 'createdAt' });
  const rows = await read(of, (tx, take) => tx.crmTask.findMany({ where: { AND: [visibleTasks(of.scope), narrowed] }, include: { assignee: PERSON, createdBy: PERSON, shop: SHOP }, orderBy: NEWEST, take }));
  return rows.map((row) => taskRecord(row, of.timeZone, of.today));
}

async function campaigns(of: Reading): Promise<ReportRecord[]> {
  const { scope } = of;
  const where: Prisma.CrmCampaignWhereInput = { companyId: scope.companyId, ...(scope.company ? {} : { shopId: { in: scope.managedShopIds } }), ...during<Prisma.CrmCampaignWhereInput>(of, { added: 'createdAt', approved: 'approvedAt', finished: 'finishedAt' }) };
  const rows = await read(of, (tx, take) => tx.crmCampaign.findMany({ where, include: { shop: SHOP }, orderBy: NEWEST, take }));
  const counts = await timed(of.prisma, LIMITS.timeoutMs, (tx) => tx.crmCampaignRecipient.groupBy({ by: ['campaignId', 'state'], where: { companyId: scope.companyId, campaignId: { in: rows.map((row) => row.id) } }, _count: { _all: true, deliveredAt: true, readAt: true, answeredAt: true, stoppedAt: true } }));
  return rows.map((row) => campaignRecord(row, counts.filter((one) => one.campaignId === row.id).map((one) => ({ state: one.state, ...one._count })), of.timeZone));
}

async function complaints(of: Reading): Promise<ReportRecord[]> {
  const { scope } = of;
  const where: Prisma.CrmComplaintWhereInput = { companyId: scope.companyId, ...(scope.company ? {} : { shopId: { in: scope.shopIds } }), ...during<Prisma.CrmComplaintWhereInput>(of, { added: 'createdAt', solved: 'solvedAt' }) };
  const rows = await read(of, (tx, take) => tx.crmComplaint.findMany({ where, include: { customer: { select: { customerName: true } }, feedback: { select: { rating: true } } }, orderBy: NEWEST, take }));
  const [owners, shops] = await Promise.all([
    of.prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((row) => row.ownerId ?? []))] } }, select: { id: true, name: true, email: true } }),
    of.prisma.shop.findMany({ where: { companyId: scope.companyId }, select: { id: true, shopName: true } }),
  ]);
  return rows.map((row) => complaintRecord(row, { owner: owners.find((one) => one.id === row.ownerId) ?? null, shop: shops.find((one) => one.id === row.shopId) ?? null }, of.timeZone));
}

const READERS: Record<Dataset, (of: Reading) => Promise<ReportRecord[]>> = { leads, deals, leads_deals: leadsWithDeals, calls, tasks, campaigns, complaints };
export function recordsOf(dataset: Dataset, of: Reading): Promise<ReportRecord[]> {
  const reader = Object.hasOwn(READERS, dataset) ? READERS[dataset] : undefined;
  if (typeof reader !== 'function') throw new BadRequestException('There is no such report');
  return reader(of);
}
