import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InvoiceKind, InvoiceStatus, Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { accessibleShopIds, assertShopScope, isShopScopedRole, requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { selfAndAncestors } from './tree';

export type SalesBy = 'group' | 'territory' | 'sales-person';
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const dayStart = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00.000Z`);

type Row = { key: string | null; name: string; path: string; invoices: number; beforeTax: number; tax: number; total: number; credited: number };

/**
 * B2.2c: sales by customer group, territory and sales person, and the commission earned on paid
 * invoices. Invoices and debit notes in the period, not void and not opening balances, in the
 * shops the user may see. Groups and territories are the customer's as they are now; the sales
 * person is the one the invoice credits.
 */
@Injectable()
export class CrmReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async salesBy(user: RequestUser, q: { by: SalesBy; from: string; to: string; shopId?: string }) {
    const companyId = requireCompanyId(user);
    const invoices = await this.invoices(user, q, { customer: { select: { customerGroupId: true, territoryId: true } } });
    const kind = q.by === 'group' ? 'customerGroup' : q.by === 'territory' ? 'territory' : 'salesPerson';
    const nodes = await (this.prisma[kind] as unknown as { findMany(a: unknown): Promise<{ id: string; name: string; parentId: string | null }[]> }).findMany({
      where: { companyId },
      select: { id: true, name: true, parentId: true },
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const path = (id: string) =>
      selfAndAncestors(id, nodes)
        .reverse()
        .map((n) => byId.get(n)?.name ?? '')
        .join(' › ');
    const rows = new Map<string | null, Row>();
    for (const inv of invoices) {
      const key = q.by === 'group' ? inv.customer.customerGroupId : q.by === 'territory' ? inv.customer.territoryId : inv.salesPersonId;
      const row = rows.get(key) ?? { key, name: key ? (byId.get(key)?.name ?? '—') : NONE[q.by], path: key ? path(key) : NONE[q.by], invoices: 0, beforeTax: 0, tax: 0, total: 0, credited: 0 };
      row.invoices += 1;
      row.beforeTax += Number(inv.totalValue) - Number(inv.taxAmount);
      row.tax += Number(inv.taxAmount);
      row.total += Number(inv.totalValue);
      row.credited += Number(inv.creditedValue);
      rows.set(key, row);
    }
    const out = [...rows.values()].map((r) => ({ ...r, beforeTax: round2(r.beforeTax), tax: round2(r.tax), total: round2(r.total), credited: round2(r.credited) }));
    out.sort((a, b) => b.beforeTax - a.beforeTax || a.path.localeCompare(b.path));
    const sum = (k: 'invoices' | 'beforeTax' | 'tax' | 'total' | 'credited') => round2(out.reduce((s, r) => s + r[k], 0));
    return { by: q.by, from: q.from, to: q.to, rows: out, totals: { invoices: sum('invoices'), beforeTax: sum('beforeTax'), tax: sum('tax'), total: sum('total'), credited: sum('credited') } };
  }

  /**
   * Commission per invoice: the sales person's rate × the invoice's value before tax, earned in
   * proportion to what is paid (amounts credited back reduce what is due).
   */
  async commission(user: RequestUser, q: { from: string; to: string; shopId?: string; salesPersonId?: string }) {
    const companyId = requireCompanyId(user);
    const invoices = await this.invoices(user, q, { customer: { select: { customerName: true } } }, { salesPersonId: q.salesPersonId ?? { not: null } });
    const people = await this.prisma.salesPerson.findMany({ where: { companyId }, select: { id: true, name: true, commissionRate: true } });
    const personOf = new Map(people.map((p) => [p.id, p]));
    const lines = invoices
      .filter((inv) => inv.salesPersonId && personOf.has(inv.salesPersonId))
      .map((inv) => {
        const person = personOf.get(inv.salesPersonId!)!;
        const rate = Number(person.commissionRate);
        const total = Number(inv.totalValue);
        const beforeTax = total - Number(inv.taxAmount);
        const due = Math.max(total - Number(inv.creditedValue), 0);
        const paidShare = due > 0 ? Math.min(Number(inv.paidValue) / due, 1) : total > 0 ? 1 : 0;
        // Credited amounts take their share of the commission back.
        const base = total > 0 ? beforeTax * (due / total) : 0;
        return {
          invoiceId: inv.id,
          invoiceNumber: inv.invoiceNumber,
          invoiceDate: inv.invoiceDate.toISOString().slice(0, 10),
          customerName: inv.customer.customerName,
          salesPersonId: person.id,
          salesPersonName: person.name,
          rate,
          beforeTax: round2(beforeTax),
          due: round2(due),
          paid: round2(Number(inv.paidValue)),
          paidShare: Math.round(paidShare * 10000) / 10000,
          commission: round2((base * rate) / 100),
          earned: round2((base * rate * paidShare) / 100),
        };
      });
    const perPerson = new Map<string, { salesPersonId: string; salesPersonName: string; rate: number; invoices: number; beforeTax: number; commission: number; earned: number }>();
    for (const l of lines) {
      const p = perPerson.get(l.salesPersonId) ?? { salesPersonId: l.salesPersonId, salesPersonName: l.salesPersonName, rate: l.rate, invoices: 0, beforeTax: 0, commission: 0, earned: 0 };
      p.invoices += 1;
      p.beforeTax = round2(p.beforeTax + l.beforeTax);
      p.commission = round2(p.commission + l.commission);
      p.earned = round2(p.earned + l.earned);
      perPerson.set(l.salesPersonId, p);
    }
    return { from: q.from, to: q.to, people: [...perPerson.values()].sort((a, b) => b.earned - a.earned), invoices: lines };
  }

  private async invoices<I extends Prisma.InvoiceHeaderInclude>(user: RequestUser, q: { from: string; to: string; shopId?: string }, include: I, extra: Prisma.InvoiceHeaderWhereInput = {}) {
    if (!q.from || !q.to || q.from > q.to) throw new BadRequestException('Give a period: from on or before to');
    const shopIds = this.shopIds(user, q.shopId);
    return this.prisma.invoiceHeader.findMany({
      where: {
        shopId: { in: shopIds },
        invoiceDate: { gte: dayStart(q.from), lte: dayStart(q.to) },
        kind: { in: [InvoiceKind.INVOICE, InvoiceKind.DEBIT_NOTE] },
        status: { not: InvoiceStatus.VOID },
        isOpening: false,
        ...extra,
      },
      include,
      orderBy: [{ invoiceDate: 'asc' }, { invoiceNumber: 'asc' }],
    }) as unknown as Promise<Prisma.InvoiceHeaderGetPayload<{ include: I }>[]>;
  }

  /** The shops the user may report on, as the other reports (B6.1a-3). */
  private shopIds(user: RequestUser, shopId?: string): string[] {
    if (shopId) {
      assertShopScope(user, shopId);
      return [shopId];
    }
    const ids = isShopScopedRole(user.role) ? accessibleShopIds(user) : (shopIdsForUser(user) ?? []);
    if (!ids.length) throw new ForbiddenException('Organisation scope is required');
    return ids;
  }
}

const NONE: Record<SalesBy, string> = { group: 'No group', territory: 'No territory', 'sales-person': 'No sales person' };
