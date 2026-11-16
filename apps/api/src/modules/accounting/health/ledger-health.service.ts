import { Injectable, NotFoundException } from '@nestjs/common';
import { reportCsvCell } from '../../reports/report-csv';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

export type HealthDifference = { label: string; ledger: string; documents: string; difference: string };

export type HealthCheck = {
  key: 'ledger_balanced' | 'stock_matches' | 'receivables_match' | 'payables_match' | 'vouchers_complete';
  title: string;
  ok: boolean;
  detail: string;
  /** The largest differences (at most 20). */
  differences: HealthDifference[];
};

export type HealthRun = { id: string; status: 'OK' | 'ISSUES'; trigger: string; ranAt: string; checks: HealthCheck[] };

/** A posted document the books have no voucher for. */
export type MissingVoucher = { documentType: string; documentId: string; number: string; date: string; amount: string };

/** Most runs one history request returns. */
export const MAX_HISTORY = 60;

/**
 * The documents that post their own vouchers, and how to tell one that should have: posted (not a draft), dated on or
 * after the day the books start, made after they were activated, and worth something. Receipts and supplier payments
 * made through a payment entry post nothing of their own (the entry does).
 */
const MISSING_VOUCHER_SQL = (companyId: string) => Prisma.sql`
  WITH books AS (
    SELECT books_start_date AS start, activated_at FROM accounting_settings
    WHERE company_id = ${companyId}::uuid AND status::text = 'ACTIVE' AND books_start_date IS NOT NULL AND activated_at IS NOT NULL
  ), docs AS (
    SELECT 'INVOICE' AS document_type, i.id, i.invoice_number AS number, i.invoice_date AS date, i.total_value AS amount
      FROM invoice_header i JOIN shops s ON s.id = i.shop_id, books
      WHERE s.company_id = ${companyId}::uuid AND i.status::text NOT IN ('DRAFT') AND i.total_value <> 0
        AND i.invoice_date >= books.start AND i.created_at >= books.activated_at
    UNION ALL
    SELECT 'PAYMENT_RECEIPT', r.id, r.receipt_number, r.receipt_date, r.amount
      FROM payment_receipts r JOIN shops s ON s.id = r.shop_id, books
      WHERE s.company_id = ${companyId}::uuid AND r.payment_entry_id IS NULL AND r.amount <> 0
        AND r.receipt_date >= books.start AND r.created_at >= books.activated_at
    UNION ALL
    SELECT 'SUPPLIER_BILL', b.id, b.bill_number, b.bill_date, b.total_value
      FROM supplier_bill_header b JOIN shops s ON s.id = b.shop_id, books
      WHERE s.company_id = ${companyId}::uuid AND b.status::text NOT IN ('DRAFT') AND b.total_value <> 0
        AND b.bill_date >= books.start AND b.created_at >= books.activated_at
    UNION ALL
    SELECT 'SUPPLIER_PAYMENT', p.id, p.payment_number, p.payment_date, p.amount
      FROM supplier_payments p JOIN shops s ON s.id = p.shop_id, books
      WHERE s.company_id = ${companyId}::uuid AND p.payment_entry_id IS NULL AND p.amount <> 0
        AND p.payment_date >= books.start AND p.created_at >= books.activated_at
    UNION ALL
    SELECT 'CREDIT_NOTE', c.id, c.credit_number, c.credit_date, c.amount
      FROM credit_notes c JOIN shops s ON s.id = c.shop_id, books
      WHERE s.company_id = ${companyId}::uuid AND c.status::text NOT IN ('DRAFT') AND c.amount <> 0
        AND c.credit_date >= books.start AND c.created_at >= books.activated_at
    UNION ALL
    SELECT 'GOODS_RECEIPT', g.id, g.gr_number, g.gr_date, coalesce(g.total_value, 0)
      FROM goods_receipt_header g JOIN shops s ON s.id = g.shop_id, books
      WHERE s.company_id = ${companyId}::uuid AND g.status::text = 'POSTED' AND coalesce(g.total_value, 0) <> 0
        AND g.gr_date >= books.start AND g.created_at >= books.activated_at
  )
  SELECT d.document_type, d.id::text AS document_id, d.number, d.date, d.amount
  FROM docs d
  WHERE NOT EXISTS (
    SELECT 1 FROM gl_vouchers v WHERE v.company_id = ${companyId}::uuid AND v.source_type = d.document_type AND v.source_id = d.id
  )
  ORDER BY d.date, d.number`;

const DOCUMENT_WORD: Record<string, string> = {
  INVOICE: 'invoice',
  PAYMENT_RECEIPT: 'receipt',
  SUPPLIER_BILL: 'supplier bill',
  SUPPLIER_PAYMENT: 'supplier payment',
  CREDIT_NOTE: 'credit note',
  GOODS_RECEIPT: 'goods receipt',
};

const MAX_DIFFERENCES = 20;
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const money = (v: Prisma.Decimal) => v.toFixed(2);

/** Compare ledger and document figures per key; returns the keys where they differ, largest first. */
export function compareBalances(
  ledger: Map<string, Prisma.Decimal>,
  documents: Map<string, Prisma.Decimal>,
  labelOf: (key: string) => string,
): HealthDifference[] {
  const keys = new Set([...ledger.keys(), ...documents.keys()]);
  const out: { diff: Prisma.Decimal; row: HealthDifference }[] = [];
  for (const key of keys) {
    const l = ledger.get(key) ?? new Prisma.Decimal(0);
    const d = documents.get(key) ?? new Prisma.Decimal(0);
    const diff = l.sub(d);
    if (!diff.eq(0)) out.push({ diff, row: { label: labelOf(key), ledger: money(l), documents: money(d), difference: money(diff) } });
  }
  return out.sort((a, b) => b.diff.abs().cmp(a.diff.abs())).map((o) => o.row);
}

const toMap = (rows: { key: string; amount: Prisma.Decimal.Value | null }[]) => new Map(rows.map((r) => [r.key, D(r.amount)]));

/**
 * The ledger health check (accounting roadmap slice 2.6b): the ledger balances,
 * and Stock In Hand, Debtors and Creditors agree with the stock ledger and the
 * open documents, shop by shop and party by party. Run nightly for every
 * company with active books, or on demand; each run is kept.
 */
@Injectable()
export class LedgerHealthService {
  constructor(private readonly prisma: PrismaService) {}

  async history(companyId: string, take = 10) {
    const runs = await this.prisma.ledgerHealthRun.findMany({ where: { companyId }, orderBy: { ranAt: 'desc' }, take: Math.min(Math.max(take, 1), MAX_HISTORY) });
    return runs.map((r) => ({ id: r.id, status: r.status, trigger: r.trigger, ranAt: r.ranAt.toISOString(), ranBy: r.ranBy, checks: r.checks as unknown as HealthCheck[] }));
  }

  /** One run, as it was recorded. */
  async get(companyId: string, id: string) {
    const r = await this.prisma.ledgerHealthRun.findFirst({ where: { id, companyId } });
    if (!r) throw new NotFoundException('Health check run not found');
    return { id: r.id, status: r.status, trigger: r.trigger, ranAt: r.ranAt.toISOString(), ranBy: r.ranBy, checks: r.checks as unknown as HealthCheck[] };
  }

  /** A run's differences as CSV, check by check. */
  async csv(companyId: string, id: string): Promise<{ filename: string; content: string }> {
    const run = await this.get(companyId, id);
    const lines: (string | number)[][] = [['Check', 'Passed', 'Item', 'Ledger', 'Documents', 'Difference']];
    for (const check of run.checks) {
      if (!check.differences.length) lines.push([check.title, check.ok ? 'Yes' : 'No', '', '', '', '']);
      for (const d of check.differences) lines.push([check.title, check.ok ? 'Yes' : 'No', d.label, Number(d.ledger), Number(d.documents), Number(d.difference)]);
    }
    return { filename: `ledger-health-${run.ranAt.slice(0, 10)}.csv`, content: `${lines.map((l) => l.map((c) => reportCsvCell(c)).join(',')).join('\n')}\n` };
  }

  /** Posted documents dated in the books that have no voucher (none while the books are not active). */
  async missingVouchers(companyId: string): Promise<MissingVoucher[]> {
    const rows = await this.prisma.$queryRaw<{ document_type: string; document_id: string; number: string; date: Date; amount: Prisma.Decimal }[]>(MISSING_VOUCHER_SQL(companyId));
    return rows.map((r) => ({ documentType: r.document_type, documentId: r.document_id, number: r.number, date: r.date.toISOString().slice(0, 10), amount: D(r.amount).toFixed(2) }));
  }

  async run(companyId: string, trigger: 'SCHEDULED' | 'MANUAL', ranBy: string | null = null): Promise<HealthRun> {
    const checks = await this.checks(companyId);
    const status = checks.every((c) => c.ok) ? 'OK' : 'ISSUES';
    const row = await this.prisma.ledgerHealthRun.create({
      data: { companyId, trigger, status, checks: checks as unknown as Prisma.InputJsonValue, ranBy },
    });
    return { id: row.id, status, trigger, ranAt: row.ranAt.toISOString(), checks };
  }

  async checks(companyId: string): Promise<HealthCheck[]> {
    const db = this.prisma;
    const accounts = await db.glAccount.findMany({
      where: { companyId, templateKey: { in: ['stock_in_hand', 'debtors', 'creditors'] } },
      select: { id: true, templateKey: true },
    });
    const acc = new Map(accounts.map((a) => [a.templateKey!, a.id]));
    const [shops, customers, suppliers] = await Promise.all([
      db.shop.findMany({ where: { companyId }, select: { id: true, shopName: true } }),
      db.customer.findMany({ where: { shop: { companyId } }, select: { id: true, customerName: true } }),
      db.supplier.findMany({ where: { companyId }, select: { id: true, supplierName: true } }),
    ]);
    const shopName = new Map(shops.map((s) => [s.id, s.shopName]));
    const customerName = new Map(customers.map((c) => [c.id, c.customerName]));
    const supplierName = new Map(suppliers.map((s) => [s.id, s.supplierName]));

    // 1. The ledger balances, in total and voucher by voucher.
    const [totals] = await db.$queryRaw<{ debit: Prisma.Decimal | null; credit: Prisma.Decimal | null }[]>(Prisma.sql`
      SELECT sum(debit) AS debit, sum(credit) AS credit FROM gl_entries WHERE company_id = ${companyId}::uuid`);
    const unbalanced = await db.$queryRaw<{ reference: string | null; diff: Prisma.Decimal }[]>(Prisma.sql`
      SELECT v.reference, sum(e.debit) - sum(e.credit) AS diff
      FROM gl_vouchers v JOIN gl_entries e ON e.voucher_id = v.id
      WHERE v.company_id = ${companyId}::uuid
      GROUP BY v.id, v.reference HAVING sum(e.debit) <> sum(e.credit)
      LIMIT ${MAX_DIFFERENCES}`);
    const totalDiff = D(totals?.debit).sub(D(totals?.credit));
    const balanced: HealthCheck = {
      key: 'ledger_balanced',
      title: 'Ledger balances',
      ok: totalDiff.eq(0) && unbalanced.length === 0,
      detail: totalDiff.eq(0) && unbalanced.length === 0 ? 'Debits equal credits, in total and in every voucher.' : `Debits and credits differ by ${money(totalDiff.abs())}.`,
      differences: unbalanced.map((u) => ({ label: u.reference ?? 'Voucher', ledger: money(D(u.diff)), documents: '0.00', difference: money(D(u.diff)) })),
    };

    // 2. Stock In Hand per shop = the stock ledger's value per shop.
    const glStock = acc.get('stock_in_hand')
      ? toMap(await db.$queryRaw(Prisma.sql`
          SELECT shop_id::text AS key, sum(debit) - sum(credit) AS amount FROM gl_entries
          WHERE company_id = ${companyId}::uuid AND account_id = ${acc.get('stock_in_hand')}::uuid GROUP BY shop_id`))
      : new Map<string, Prisma.Decimal>();
    const stockValue = toMap(await db.$queryRaw(Prisma.sql`
      SELECT ss.shop_id::text AS key, sum(ss.stock_value) AS amount
      FROM stock_summary ss JOIN shops s ON s.id = ss.shop_id
      WHERE s.company_id = ${companyId}::uuid GROUP BY ss.shop_id`));
    const stockDiffs = compareBalances(glStock, stockValue, (k) => shopName.get(k) ?? 'No shop');
    const stock: HealthCheck = {
      key: 'stock_matches',
      title: 'Stock In Hand matches the stock ledger',
      ok: stockDiffs.length === 0,
      detail: stockDiffs.length ? `${stockDiffs.length} shop(s) differ. Stock moved without a voucher, or opening stock was not posted.` : 'Every shop agrees.',
      differences: stockDiffs.slice(0, MAX_DIFFERENCES),
    };

    // 3. Debtors per customer = open invoices less unapplied credit notes.
    const glDebtors = acc.get('debtors')
      ? toMap(await db.$queryRaw(Prisma.sql`
          SELECT party_id::text AS key, sum(debit) - sum(credit) AS amount FROM gl_entries
          WHERE company_id = ${companyId}::uuid AND account_id = ${acc.get('debtors')}::uuid AND party_id IS NOT NULL GROUP BY party_id`))
      : new Map<string, Prisma.Decimal>();
    const openInvoices = await db.$queryRaw<{ key: string; amount: Prisma.Decimal }[]>(Prisma.sql`
      -- In the base currency, as the books carry it (6.1b).
      SELECT i.customer_id::text AS key, sum(round(i.total_value * coalesce(i.fx_rate_used, 1), 2) - round((i.paid_value + i.credited_value) * coalesce(i.fx_rate_used, 1), 2)) AS amount
      FROM invoice_header i JOIN shops s ON s.id = i.shop_id
      WHERE s.company_id = ${companyId}::uuid AND i.status::text NOT IN ('DRAFT', 'VOID') GROUP BY i.customer_id`);
    const unappliedCredit = await db.$queryRaw<{ key: string; amount: Prisma.Decimal }[]>(Prisma.sql`
      SELECT cn.customer_id::text AS key, sum(cn.amount - cn.applied_amount) AS amount
      FROM credit_notes cn JOIN shops s ON s.id = cn.shop_id
      WHERE s.company_id = ${companyId}::uuid AND cn.status::text <> 'VOID' GROUP BY cn.customer_id`);
    const receivable = toMap(openInvoices);
    for (const c of unappliedCredit) receivable.set(c.key, (receivable.get(c.key) ?? new Prisma.Decimal(0)).sub(D(c.amount)));
    for (const a of await this.unallocatedAdvances(db, companyId, 'RECEIVE')) receivable.set(a.key, (receivable.get(a.key) ?? new Prisma.Decimal(0)).sub(D(a.amount)));
    const debtorDiffs = compareBalances(glDebtors, receivable, (k) => customerName.get(k) ?? 'Unknown customer');
    const receivables: HealthCheck = {
      key: 'receivables_match',
      title: 'Customer balances match open invoices',
      ok: debtorDiffs.length === 0,
      detail: debtorDiffs.length ? `${debtorDiffs.length} customer(s) differ. Opening balances may be missing, or a document posted without its voucher.` : 'Every customer agrees.',
      differences: debtorDiffs.slice(0, MAX_DIFFERENCES),
    };

    // 4. Creditors per supplier = open bills less returns not set against a bill.
    const glCreditors = acc.get('creditors')
      ? toMap(await db.$queryRaw(Prisma.sql`
          SELECT party_id::text AS key, sum(credit) - sum(debit) AS amount FROM gl_entries
          WHERE company_id = ${companyId}::uuid AND account_id = ${acc.get('creditors')}::uuid AND party_id IS NOT NULL GROUP BY party_id`))
      : new Map<string, Prisma.Decimal>();
    const openBills = await db.$queryRaw<{ key: string; amount: Prisma.Decimal }[]>(Prisma.sql`
      -- In the base currency, as the books carry it (6.1c).
      SELECT b.supplier_id::text AS key, sum(round(b.total_value * coalesce(b.fx_rate_used, 1), 2) - round((b.paid_value + b.debited_value + b.tds_amount) * coalesce(b.fx_rate_used, 1), 2)) AS amount
      FROM supplier_bill_header b JOIN shops s ON s.id = b.shop_id
      WHERE s.company_id = ${companyId}::uuid AND b.status::text NOT IN ('DRAFT', 'VOID') GROUP BY b.supplier_id`);
    // Returns whose stock has left (a submitted return has posted nothing until the supplier acknowledges it).
    const undebitedReturns = await db.$queryRaw<{ key: string; amount: Prisma.Decimal }[]>(Prisma.sql`
      SELECT r.supplier_id::text AS key, sum(r.total_value - r.debited_amount) AS amount
      FROM supplier_returns r JOIN shops s ON s.id = r.shop_id
      WHERE s.company_id = ${companyId}::uuid AND r.supplier_id IS NOT NULL
        AND r.status::text IN ('POSTED', 'ACKNOWLEDGED', 'DONE') GROUP BY r.supplier_id`);
    const payable = toMap(openBills);
    for (const r of undebitedReturns) payable.set(r.key, (payable.get(r.key) ?? new Prisma.Decimal(0)).sub(D(r.amount)));
    for (const a of await this.unallocatedAdvances(db, companyId, 'PAY')) payable.set(a.key, (payable.get(a.key) ?? new Prisma.Decimal(0)).sub(D(a.amount)));
    const creditorDiffs = compareBalances(glCreditors, payable, (k) => supplierName.get(k) ?? 'Unknown supplier');
    const payables: HealthCheck = {
      key: 'payables_match',
      title: 'Supplier balances match open bills',
      ok: creditorDiffs.length === 0,
      detail: creditorDiffs.length ? `${creditorDiffs.length} supplier(s) differ. Opening balances may be missing, or a document posted without its voucher.` : 'Every supplier agrees.',
      differences: creditorDiffs.slice(0, MAX_DIFFERENCES),
    };

    // 5. Every posted document dated in the books has its voucher.
    const missing = await this.missingVouchers(companyId);
    const vouchers: HealthCheck = {
      key: 'vouchers_complete',
      title: 'Every posted document has its voucher',
      ok: missing.length === 0,
      detail: missing.length
        ? `${missing.length} document(s) dated in the books have no voucher: they changed nothing in the ledger.`
        : 'Every invoice, receipt, bill, payment, credit note and goods receipt dated in the books has posted.',
      differences: missing.slice(0, MAX_DIFFERENCES).map((m) => ({ label: `${m.number} (${DOCUMENT_WORD[m.documentType] ?? m.documentType}, ${m.date})`, ledger: '0.00', documents: m.amount, difference: D(m.amount).neg().toFixed(2) })),
    };

    return [balanced, stock, receivables, payables, vouchers];
  }

  /** Per party, the part of its posted payment entries not yet allocated to an invoice or bill (advances). */
  private unallocatedAdvances(db: Prisma.TransactionClient | PrismaService, companyId: string, paymentType: 'RECEIVE' | 'PAY') {
    return db.$queryRaw<{ key: string; amount: Prisma.Decimal }[]>(Prisma.sql`
      SELECT pe.party_id::text AS key, sum(pe.amount - coalesce(a.allocated, 0)) AS amount
      FROM payment_entries pe
      LEFT JOIN (SELECT payment_entry_id, sum(amount) AS allocated FROM payment_entry_allocations GROUP BY payment_entry_id) a
        ON a.payment_entry_id = pe.id
      WHERE pe.company_id = ${companyId}::uuid AND pe.payment_type::text = ${paymentType} AND pe.status::text = 'SUBMITTED'
      GROUP BY pe.party_id`);
  }
}
