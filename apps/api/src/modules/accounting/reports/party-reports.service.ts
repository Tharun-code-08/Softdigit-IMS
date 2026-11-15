import { BadRequestException, Injectable } from '@nestjs/common';
import { GlPartyType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { AccountingReportsService } from './accounting-reports.service';
import { type AgingBasis, bucketLabels, bucketOf, parseBuckets } from './aging-rules';

const ZERO = new Prisma.Decimal(0);
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const iso = (d: Date) => d.toISOString().slice(0, 10);

export type AgingSide = 'RECEIVABLE' | 'PAYABLE';

type OpenDocument = { id: string; number: string; kind: string; partyId: string; documentDate: Date; dueDate: Date | null; total: Prisma.Decimal; open: Prisma.Decimal };

export type AgingDocument = { id: string; number: string; kind: string; documentDate: string; dueDate: string | null; days: number; bucket: number; total: string; open: string };
export type AgingRow = { partyId: string; partyName: string; buckets: string[]; total: string; unallocated: string; net: string; documents?: AgingDocument[] };
export type AgingReport = {
  side: AgingSide;
  basis: AgingBasis;
  asOf: string;
  columns: string[];
  rows: AgingRow[];
  totals: { buckets: string[]; total: string; unallocated: string; net: string };
};

/**
 * Party reports for receivables and payables: aging of what is open now,
 * balances per party from the ledger, and one party's ledger.
 */
@Injectable()
export class PartyReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: AccountingReportsService,
  ) {}

  /**
   * What each customer owes (or each supplier is owed), open document by open
   * document, in age buckets as of today: by due date (not due, then days
   * overdue) or by document date. Unapplied credit notes, supplier returns not
   * set against a bill and unallocated payment-entry money are shown beside the
   * buckets as unallocated, so the net agrees with the party's ledger balance.
   */
  async aging(
    companyId: string,
    query: { side: AgingSide; basis?: AgingBasis; buckets?: string; shopId?: string; partyId?: string; detail?: boolean },
  ): Promise<AgingReport> {
    const basis = query.basis ?? 'DUE_DATE';
    const settings = await this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { agingBuckets: true } });
    const buckets = parseBuckets(query.buckets, settings?.agingBuckets?.length ? settings.agingBuckets : undefined);
    const columns = bucketLabels(buckets, basis);
    const today = await this.today(companyId);
    const receivable = query.side === 'RECEIVABLE';
    const shop = query.shopId ? Prisma.sql`AND s.id = ${query.shopId}::uuid` : Prisma.empty;

    const docs: OpenDocument[] = receivable
      ? (
          await this.prisma.$queryRaw<{ id: string; number: string; kind: string; party_id: string; document_date: Date; due_date: Date | null; total: Prisma.Decimal; open: Prisma.Decimal }[]>(Prisma.sql`
            SELECT i.id, i.invoice_number AS number, i.kind::text AS kind, i.customer_id AS party_id, i.invoice_date AS document_date, i.due_date,
                   round(i.total_value * coalesce(i.fx_rate_used, 1), 2) AS total, (round(i.total_value * coalesce(i.fx_rate_used, 1), 2) - round((i.paid_value + i.credited_value) * coalesce(i.fx_rate_used, 1), 2)) AS open
            FROM invoice_header i JOIN shops s ON s.id = i.shop_id
            WHERE s.company_id = ${companyId}::uuid AND i.status::text IN ('ISSUED', 'PARTIALLY_PAID')
              AND i.total_value - i.paid_value - i.credited_value > 0 ${shop}
              ${query.partyId ? Prisma.sql`AND i.customer_id = ${query.partyId}::uuid` : Prisma.empty}`)
        ).map((r) => ({ id: r.id, number: r.number, kind: r.kind, partyId: r.party_id, documentDate: r.document_date, dueDate: r.due_date, total: D(r.total), open: D(r.open) }))
      : (
          await this.prisma.$queryRaw<{ id: string; number: string; party_id: string; document_date: Date; due_date: Date | null; total: Prisma.Decimal; open: Prisma.Decimal }[]>(Prisma.sql`
            SELECT b.id, b.bill_number AS number, b.supplier_id AS party_id, b.bill_date AS document_date, b.due_date,
                   round(b.total_value * coalesce(b.fx_rate_used, 1), 2) AS total,
                   (round(b.total_value * coalesce(b.fx_rate_used, 1), 2) - round((b.paid_value + b.debited_value + b.tds_amount) * coalesce(b.fx_rate_used, 1), 2)) AS open
            FROM supplier_bill_header b JOIN shops s ON s.id = b.shop_id
            WHERE s.company_id = ${companyId}::uuid AND b.status::text IN ('ISSUED', 'PARTIALLY_PAID')
              AND b.total_value - b.paid_value - b.debited_value - b.tds_amount > 0 ${shop}
              ${query.partyId ? Prisma.sql`AND b.supplier_id = ${query.partyId}::uuid` : Prisma.empty}`)
        ).map((r) => ({ id: r.id, number: r.number, kind: 'BILL', partyId: r.party_id, documentDate: r.document_date, dueDate: r.due_date, total: D(r.total), open: D(r.open) }));

    const unallocated = await this.unallocated(companyId, query.side, query.shopId, query.partyId);
    const partyIds = [...new Set([...docs.map((d) => d.partyId), ...unallocated.keys()])];
    const names = await this.partyNames(receivable ? GlPartyType.CUSTOMER : GlPartyType.SUPPLIER, partyIds);

    const width = columns.length;
    const rows: AgingRow[] = partyIds.map((partyId) => {
      const mine = docs.filter((d) => d.partyId === partyId);
      const sums = Array.from({ length: width }, () => ZERO);
      const documents: AgingDocument[] = [];
      for (const doc of mine) {
        const { index, days } = bucketOf(doc, today, buckets, basis);
        sums[index] = sums[index].add(doc.open);
        documents.push({
          id: doc.id,
          number: doc.number,
          kind: doc.kind,
          documentDate: iso(doc.documentDate),
          dueDate: doc.dueDate ? iso(doc.dueDate) : null,
          days,
          bucket: index,
          total: doc.total.toFixed(2),
          open: doc.open.toFixed(2),
        });
      }
      const total = sums.reduce((s, v) => s.add(v), ZERO);
      const free = unallocated.get(partyId) ?? ZERO;
      return {
        partyId,
        partyName: names.get(partyId) ?? 'Unknown',
        buckets: sums.map((v) => v.toFixed(2)),
        total: total.toFixed(2),
        unallocated: free.toFixed(2),
        net: total.sub(free).toFixed(2),
        ...(query.detail ? { documents: documents.sort((a, b) => b.days - a.days) } : {}),
      };
    });
    rows.sort((a, b) => Number(b.net) - Number(a.net) || a.partyName.localeCompare(b.partyName));

    const col = (i: number) => rows.reduce((s, r) => s.add(r.buckets[i]), ZERO).toFixed(2);
    const sum = (pick: (r: AgingRow) => string) => rows.reduce((s, r) => s.add(pick(r)), ZERO).toFixed(2);
    return {
      side: query.side,
      basis,
      asOf: iso(today),
      columns,
      rows,
      totals: { buckets: columns.map((_, i) => col(i)), total: sum((r) => r.total), unallocated: sum((r) => r.unallocated), net: sum((r) => r.net) },
    };
  }

  /**
   * Each customer's (or supplier's) balance from the ledger over a range:
   * opening, what was charged and what was settled, and closing. Customers read
   * debit positive (what they owe); suppliers credit positive (what is owed to
   * them). Opening balances, invoices, bills, payments, notes and journals all count.
   */
  async partySummary(companyId: string, query: { side: AgingSide; from?: string; to?: string; shopId?: string }) {
    const { from, to } = await this.reports.range(companyId, query.from, query.to);
    const receivable = query.side === 'RECEIVABLE';
    const partyType = receivable ? 'CUSTOMER' : 'SUPPLIER';
    const accountType = receivable ? 'RECEIVABLE' : 'PAYABLE';
    const rows = await this.prisma.$queryRaw<{ party_id: string; opening: Prisma.Decimal; debit: Prisma.Decimal; credit: Prisma.Decimal }[]>(Prisma.sql`
      SELECT e.party_id,
             coalesce(sum(CASE WHEN e.posting_date < ${iso(from)}::date THEN e.debit - e.credit END), 0) AS opening,
             coalesce(sum(CASE WHEN e.posting_date >= ${iso(from)}::date THEN e.debit END), 0) AS debit,
             coalesce(sum(CASE WHEN e.posting_date >= ${iso(from)}::date THEN e.credit END), 0) AS credit
      FROM gl_entries e JOIN gl_accounts a ON a.id = e.account_id
      WHERE e.company_id = ${companyId}::uuid AND e.party_type::text = ${partyType} AND e.party_id IS NOT NULL
        AND a.account_type::text = ${accountType} AND e.posting_date <= ${iso(to)}::date
        ${query.shopId ? Prisma.sql`AND e.shop_id = ${query.shopId}::uuid` : Prisma.empty}
      GROUP BY e.party_id`);
    const names = await this.partyNames(partyType, rows.map((r) => r.party_id));
    const sign = receivable ? 1 : -1;
    const out = rows
      .map((r) => {
        const opening = D(r.opening).mul(sign);
        const charged = receivable ? D(r.debit) : D(r.credit);
        const settled = receivable ? D(r.credit) : D(r.debit);
        const closing = opening.add(charged).sub(settled);
        return { partyId: r.party_id, partyName: names.get(r.party_id) ?? 'Unknown', opening, charged, settled, closing };
      })
      .filter((r) => !(r.opening.eq(0) && r.charged.eq(0) && r.settled.eq(0)))
      .sort((a, b) => b.closing.cmp(a.closing) || a.partyName.localeCompare(b.partyName));
    const total = (pick: (r: (typeof out)[number]) => Prisma.Decimal) => out.reduce((s, r) => s.add(pick(r)), ZERO).toFixed(2);
    return {
      side: query.side,
      from: iso(from),
      to: iso(to),
      rows: out.map((r) => ({ partyId: r.partyId, partyName: r.partyName, opening: r.opening.toFixed(2), charged: r.charged.toFixed(2), settled: r.settled.toFixed(2), closing: r.closing.toFixed(2) })),
      totals: { opening: total((r) => r.opening), charged: total((r) => r.charged), settled: total((r) => r.settled), closing: total((r) => r.closing) },
    };
  }

  /** One customer's or supplier's ledger: their lines on the receivable or payable accounts, with opening and running balance (debit positive). */
  async partyLedger(companyId: string, query: { partyType: 'CUSTOMER' | 'SUPPLIER'; partyId: string; from?: string; to?: string }) {
    const { from, to } = await this.reports.range(companyId, query.from, query.to);
    const accountType = query.partyType === 'CUSTOMER' ? 'RECEIVABLE' : 'PAYABLE';
    const names = await this.partyNames(query.partyType, [query.partyId]);
    if (!names.has(query.partyId)) throw new BadRequestException(`${query.partyType === 'CUSTOMER' ? 'Customer' : 'Supplier'} not found`);
    const scope = Prisma.sql`e.company_id = ${companyId}::uuid AND e.party_type::text = ${query.partyType} AND e.party_id = ${query.partyId}::uuid AND a.account_type::text = ${accountType}`;
    const [opening] = await this.prisma.$queryRaw<{ balance: Prisma.Decimal | null }[]>(Prisma.sql`
      SELECT sum(e.debit - e.credit) AS balance FROM gl_entries e JOIN gl_accounts a ON a.id = e.account_id
      WHERE ${scope} AND e.posting_date < ${iso(from)}::date`);
    const lines = await this.prisma.$queryRaw<
      { id: string; posting_date: Date; reference: string | null; source_type: string; description: string | null; debit: Prisma.Decimal; credit: Prisma.Decimal }[]
    >(Prisma.sql`
      SELECT e.id, e.posting_date, v.reference, v.source_type, v.description, e.debit, e.credit
      FROM gl_entries e JOIN gl_accounts a ON a.id = e.account_id JOIN gl_vouchers v ON v.id = e.voucher_id
      WHERE ${scope} AND e.posting_date >= ${iso(from)}::date AND e.posting_date <= ${iso(to)}::date
      ORDER BY e.posting_date, e.seq
      LIMIT 5000`);
    let balance = D(opening?.balance);
    const openingBalance = balance;
    let debits = ZERO;
    let credits = ZERO;
    const out = lines.map((l) => {
      balance = balance.add(l.debit).sub(l.credit);
      debits = debits.add(l.debit);
      credits = credits.add(l.credit);
      return {
        entryId: l.id,
        postingDate: iso(l.posting_date),
        reference: l.reference,
        sourceType: l.source_type,
        description: l.description,
        debit: D(l.debit).toFixed(2),
        credit: D(l.credit).toFixed(2),
        balance: balance.toFixed(2),
      };
    });
    return {
      partyType: query.partyType,
      partyId: query.partyId,
      partyName: names.get(query.partyId)!,
      from: iso(from),
      to: iso(to),
      openingBalance: openingBalance.toFixed(2),
      lines: out,
      totals: { debit: debits.toFixed(2), credit: credits.toFixed(2) },
      closingBalance: balance.toFixed(2),
      truncated: lines.length === 5000,
    };
  }

  /** Per party: credit not yet set against documents (unapplied credit notes / supplier returns, unallocated payment entries). */
  private async unallocated(companyId: string, side: AgingSide, shopId?: string, partyId?: string): Promise<Map<string, Prisma.Decimal>> {
    const shop = (col: Prisma.Sql) => (shopId ? Prisma.sql`AND ${col} = ${shopId}::uuid` : Prisma.empty);
    const party = (col: Prisma.Sql) => (partyId ? Prisma.sql`AND ${col} = ${partyId}::uuid` : Prisma.empty);
    const rows =
      side === 'RECEIVABLE'
        ? await this.prisma.$queryRaw<{ key: string; amount: Prisma.Decimal }[]>(Prisma.sql`
            SELECT key, sum(amount) AS amount FROM (
              SELECT cn.customer_id AS key, cn.amount - cn.applied_amount AS amount
              FROM credit_notes cn JOIN shops s ON s.id = cn.shop_id
              WHERE s.company_id = ${companyId}::uuid AND cn.status::text <> 'VOID' ${shop(Prisma.sql`cn.shop_id`)} ${party(Prisma.sql`cn.customer_id`)}
              UNION ALL
              SELECT pe.party_id, pe.amount - coalesce((SELECT sum(a.amount) FROM payment_entry_allocations a WHERE a.payment_entry_id = pe.id), 0)
              FROM payment_entries pe
              WHERE pe.company_id = ${companyId}::uuid AND pe.payment_type::text = 'RECEIVE' AND pe.status::text = 'SUBMITTED'
                ${shop(Prisma.sql`pe.shop_id`)} ${party(Prisma.sql`pe.party_id`)}
            ) x WHERE amount <> 0 GROUP BY key`)
        : await this.prisma.$queryRaw<{ key: string; amount: Prisma.Decimal }[]>(Prisma.sql`
            SELECT key, sum(amount) AS amount FROM (
              SELECT r.supplier_id AS key, r.total_value - r.debited_amount AS amount
              FROM supplier_returns r JOIN shops s ON s.id = r.shop_id
              WHERE s.company_id = ${companyId}::uuid AND r.supplier_id IS NOT NULL
                AND r.status::text IN ('POSTED', 'ACKNOWLEDGED', 'DONE') ${shop(Prisma.sql`r.shop_id`)} ${party(Prisma.sql`r.supplier_id`)}
              UNION ALL
              SELECT pe.party_id, pe.amount - coalesce((SELECT sum(a.amount) FROM payment_entry_allocations a WHERE a.payment_entry_id = pe.id), 0)
              FROM payment_entries pe
              WHERE pe.company_id = ${companyId}::uuid AND pe.payment_type::text = 'PAY' AND pe.status::text = 'SUBMITTED'
                ${shop(Prisma.sql`pe.shop_id`)} ${party(Prisma.sql`pe.party_id`)}
            ) x WHERE amount <> 0 GROUP BY key`);
    return new Map(rows.map((r) => [r.key, D(r.amount)]));
  }

  private async partyNames(partyType: GlPartyType | 'CUSTOMER' | 'SUPPLIER', ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    if (partyType === 'CUSTOMER') {
      const rows = await this.prisma.customer.findMany({ where: { id: { in: ids } }, select: { id: true, customerName: true } });
      return new Map(rows.map((r) => [r.id, r.customerName]));
    }
    const rows = await this.prisma.supplier.findMany({ where: { id: { in: ids } }, select: { id: true, supplierName: true } });
    return new Map(rows.map((r) => [r.id, r.supplierName]));
  }

  private async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }
}
