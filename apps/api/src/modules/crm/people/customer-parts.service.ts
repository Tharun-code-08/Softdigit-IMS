import { Injectable } from '@nestjs/common';
import { CrmStageKind, CrmStatusKind, type Prisma } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { StatementsService } from '../../statements/statements.service';
import { visibleDeals, visibleLeads, visiblePeriods } from '../access/crm-access';
import type { Opened } from '../leads/leads.service';

/** Rows shown of each part; its count is of all of them. */
const SHOWN = 10;
/** Customers of one company whose statements are added up. Reading more would keep the page waiting. */
const MOST_STATEMENTS = 20;
export type KnownContact = { id: string; customerId: string | null; shopId: string | null };
type Part<T> = { total: number; items: T[] } | null;

const person = (one: { name: string | null; email: string } | null) => (one ? (one.name ?? one.email) : null);
const text = (value: Prisma.Decimal | null) => value?.toString() ?? null;
const OWNER = { select: { name: true, email: true } } as const;
const NEWEST = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

/**
 * Everything the shop has with a person or a company, each part by the rights of its own page: one the reader may not
 * open, or that is switched off, is null, and is not shown as if there were nothing.
 */
@Injectable()
export class CustomerPartsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
    private readonly statements: StatementsService,
  ) {}

  async of(user: RequestUser, { scope, setup }: Opened, contacts: KnownContact[]) {
    const contactId = { in: contacts.map((one) => one.id) };
    // What staff and customers say to each other, and what is owed, is not for another system, nor for support.
    const inPerson = !user.apiKeyId && !user.supportSessionId;
    const may = (shopId: string | null, permission: string) => shopId !== null && (scope.company || scope.shopIds.includes(shopId)) && holdsPermission(user.shopPermissions?.[shopId] ?? user.permissions, permission);
    const customersFor = (permission: string) => [...new Set(contacts.flatMap((one) => (one.customerId && may(one.shopId, permission) ? [one.customerId] : [])))];
    const mayIn = (permission: string) => contacts.some((one) => may(one.shopId, permission));
    const customers = customersFor('shop:read');
    const on = (key: 'sales-quotations' | 'sales' | 'invoices') => this.modules.isEnabled(scope.companyId, null, key);
    const seesSales = mayIn('shop:read');

    const [leads, deals, chats, quotations, orders, complaints, care, money] = await Promise.all([
      this.leadsOf({ AND: [visibleLeads(scope), { contactId }] }),
      setup.features.deals ? this.dealsOf({ AND: [visibleDeals(scope), { OR: [{ contactId }, { contacts: { some: { contactId } } }] }] }) : null,
      setup.features.inbox && inPerson ? this.chatsOf({ AND: [visiblePeriods(scope), { contactId }] }) : null,
      seesSales && (await on('sales-quotations')) ? this.quotationsOf(customers) : null,
      seesSales && (await on('sales')) ? this.ordersOf(customers) : null,
      setup.features.care && inPerson && seesSales ? this.complaintsOf(customers) : null,
      setup.features.care && inPerson && seesSales ? this.careOf(customers) : null,
      setup.customerMoney && inPerson && mayIn('accounting:read') && (await on('invoices')) ? this.moneyOf(user, customersFor('accounting:read')) : null,
    ]);
    return { leads, deals, chats, quotations, orders, complaints, care, money };
  }

  private async leadsOf(where: Prisma.CrmLeadWhereInput) {
    // Counted over all of them, not over the ones shown.
    const open = { AND: [where, { statusKind: { notIn: [CrmStatusKind.CLOSED, CrmStatusKind.CONVERTED] } }] };
    const [total, openNow, rows] = await Promise.all([this.prisma.crmLead.count({ where }), this.prisma.crmLead.count({ where: open }), this.prisma.crmLead.findMany({ where, orderBy: NEWEST, take: SHOWN, select: { id: true, need: true, statusKey: true, statusKind: true, createdAt: true, nextFollowUpAt: true, contact: { select: { name: true } }, owner: OWNER } })]);
    return { total, open: openNow, items: rows.map(({ contact, owner, ...row }) => ({ ...row, person: contact.name, owner: person(owner) })) };
  }

  private async dealsOf(where: Prisma.CrmDealWhereInput) {
    const [total, open, rows] = await Promise.all([this.prisma.crmDeal.count({ where }), this.prisma.crmDeal.aggregate({ where: { AND: [where, { stageKind: CrmStageKind.OPEN }] }, _count: { _all: true }, _sum: { value: true } }), this.prisma.crmDeal.findMany({ where, orderBy: NEWEST, take: SHOWN, select: { id: true, title: true, pipelineKey: true, stageKey: true, stageKind: true, value: true, createdAt: true, owner: OWNER } })]);
    return { total, open: open._count._all, worth: text(open._sum.value), items: rows.map(({ value, owner, ...row }) => ({ ...row, value: text(value), owner: person(owner) })) };
  }

  private async chatsOf(where: Prisma.CrmPeriodWhereInput): Promise<Part<object>> {
    const [total, rows] = await Promise.all([this.prisma.crmPeriod.count({ where }), this.prisma.crmPeriod.findMany({ where, orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }], take: SHOWN, select: { id: true, state: true, lastMessageAt: true, endedAt: true, conversation: { select: { channel: true } }, owner: OWNER } })]);
    return { total, items: rows.map(({ conversation, owner, endedAt, ...row }) => ({ ...row, channel: conversation.channel, handedOver: endedAt !== null, owner: person(owner) })) };
  }

  private async quotationsOf(customers: string[]): Promise<Part<object>> {
    const where = { customerId: { in: customers } };
    const [total, rows] = await Promise.all([this.prisma.salesQuotationHeader.count({ where }), this.prisma.salesQuotationHeader.findMany({ where, orderBy: NEWEST, take: SHOWN, select: { id: true, quoteNumber: true, status: true, totalValue: true, createdAt: true } })]);
    return { total, items: rows.map(({ quoteNumber, totalValue, ...row }) => ({ ...row, number: quoteNumber, total: text(totalValue) })) };
  }

  private async ordersOf(customers: string[]): Promise<Part<object>> {
    const where = { customerId: { in: customers } };
    const [total, rows] = await Promise.all([this.prisma.salesOrderHeader.count({ where }), this.prisma.salesOrderHeader.findMany({ where, orderBy: [{ orderDate: 'desc' }, { id: 'desc' }], take: SHOWN, select: { id: true, soNumber: true, status: true, totalValue: true, orderDate: true } })]);
    return { total, items: rows.map(({ soNumber, totalValue, orderDate, ...row }) => ({ ...row, number: soNumber, total: text(totalValue), createdAt: orderDate })) };
  }

  private async complaintsOf(customers: string[]) {
    const where = { customerId: { in: customers } };
    // The open ones first, whatever their age.
    const [total, open, rows] = await Promise.all([this.prisma.crmComplaint.count({ where }), this.prisma.crmComplaint.count({ where: { ...where, state: { not: 'SOLVED' } } }), this.prisma.crmComplaint.findMany({ where, orderBy: [{ solvedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }, { id: 'desc' }], take: SHOWN, select: { id: true, text: true, state: true, createdAt: true } })]);
    return { total, open, items: rows };
  }

  /** What is still to be done after a sale. */
  private async careOf(customers: string[]): Promise<Part<object>> {
    const where = { customerId: { in: customers }, state: 'TASK' as const };
    const [total, rows] = await Promise.all([this.prisma.crmCareItem.count({ where }), this.prisma.crmCareItem.findMany({ where, orderBy: [{ aboutDate: 'asc' }, { id: 'asc' }], take: SHOWN, select: { id: true, kind: true, about: true, aboutDate: true } })]);
    return { total, items: rows };
  }

  /** The balance and the last lines, as the statement in Accounting has them: nothing is worked out a second way. */
  private async moneyOf(user: RequestUser, customers: string[]) {
    // Nobody who buys yet: there is no statement, which is not the same as owing nothing.
    if (customers.length === 0) return null;
    if (customers.length > MOST_STATEMENTS) return { balance: null, entries: [], customerId: null };
    // One after another: each reads a customer's whole history.
    const statements: Awaited<ReturnType<StatementsService['customer']>>[] = [];
    for (const id of customers) statements.push(await this.statements.customer(user, id));
    const entries = statements.flatMap((one) => one.entries).sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, SHOWN);
    return {
      balance: (Math.round(statements.reduce((sum, one) => sum + one.closingBalance, 0) * 100) / 100).toString(),
      entries: entries.map(({ date, type, reference, debit, credit, sourceId }) => ({ id: sourceId, date, type, reference, amount: (Math.round((debit - credit) * 100) / 100).toString() })),
      // The statement page shows one customer.
      customerId: customers.length === 1 ? customers[0]! : null,
    };
  }
}
