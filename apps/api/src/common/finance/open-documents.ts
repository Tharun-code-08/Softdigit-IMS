import { Prisma } from '@prisma/client';

/**
 * Open receivables (issued, partly paid invoices) and payables (bills), each with
 * what is still open in the company's currency. Shared by the aging report and the
 * finance overview (apps plan S5), so both count the same money.
 */

type Db = { $queryRaw: <T>(query: Prisma.Sql) => Prisma.PrismaPromise<T> };

export type OpenDocument = { id: string; number: string; kind: string; partyId: string; documentDate: Date; dueDate: Date | null; total: Prisma.Decimal; open: Prisma.Decimal };
export type OpenDocumentFilter = { shopId?: string; shopIds?: string[]; partyId?: string };

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);

function shopFilter(f: OpenDocumentFilter): Prisma.Sql {
  if (f.shopId) return Prisma.sql`AND s.id = ${f.shopId}::uuid`;
  if (f.shopIds) return Prisma.sql`AND s.id = ANY(${f.shopIds}::uuid[])`;
  return Prisma.empty;
}

export async function openReceivables(db: Db, companyId: string, f: OpenDocumentFilter = {}): Promise<OpenDocument[]> {
  const rows = await db.$queryRaw<{ id: string; number: string; kind: string; party_id: string; document_date: Date; due_date: Date | null; total: Prisma.Decimal; open: Prisma.Decimal }[]>(Prisma.sql`
    SELECT i.id, i.invoice_number AS number, i.kind::text AS kind, i.customer_id AS party_id, i.invoice_date AS document_date, i.due_date,
           round(i.total_value * coalesce(i.fx_rate_used, 1), 2) AS total, (round(i.total_value * coalesce(i.fx_rate_used, 1), 2) - round((i.paid_value + i.credited_value) * coalesce(i.fx_rate_used, 1), 2)) AS open
    FROM invoice_header i JOIN shops s ON s.id = i.shop_id
    WHERE s.company_id = ${companyId}::uuid AND i.status::text IN ('ISSUED', 'PARTIALLY_PAID')
      AND i.total_value - i.paid_value - i.credited_value > 0 ${shopFilter(f)}
      ${f.partyId ? Prisma.sql`AND i.customer_id = ${f.partyId}::uuid` : Prisma.empty}`);
  return rows.map((r) => ({ id: r.id, number: r.number, kind: r.kind, partyId: r.party_id, documentDate: r.document_date, dueDate: r.due_date, total: D(r.total), open: D(r.open) }));
}

export async function openPayables(db: Db, companyId: string, f: OpenDocumentFilter = {}): Promise<OpenDocument[]> {
  const rows = await db.$queryRaw<{ id: string; number: string; party_id: string; document_date: Date; due_date: Date | null; total: Prisma.Decimal; open: Prisma.Decimal }[]>(Prisma.sql`
    SELECT b.id, b.bill_number AS number, b.supplier_id AS party_id, b.bill_date AS document_date, b.due_date,
           round(b.total_value * coalesce(b.fx_rate_used, 1), 2) AS total,
           (round(b.total_value * coalesce(b.fx_rate_used, 1), 2) - round((b.paid_value + b.debited_value + b.tds_amount) * coalesce(b.fx_rate_used, 1), 2)) AS open
    FROM supplier_bill_header b JOIN shops s ON s.id = b.shop_id
    WHERE s.company_id = ${companyId}::uuid AND b.status::text IN ('ISSUED', 'PARTIALLY_PAID')
      AND b.total_value - b.paid_value - b.debited_value - b.tds_amount > 0 ${shopFilter(f)}
      ${f.partyId ? Prisma.sql`AND b.supplier_id = ${f.partyId}::uuid` : Prisma.empty}`);
  return rows.map((r) => ({ id: r.id, number: r.number, kind: 'BILL', partyId: r.party_id, documentDate: r.document_date, dueDate: r.due_date, total: D(r.total), open: D(r.open) }));
}

export type OverdueDocument = { id: string; number: string; partyId: string; dueDate: string; daysOverdue: number; open: string };

/** The most overdue open documents (oldest due date first), at most `limit`. */
export function mostOverdue(docs: OpenDocument[], today: Date, limit = 5): OverdueDocument[] {
  const t = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return docs
    .map((d) => {
      const dueOn = d.dueDate ?? d.documentDate;
      const due = Date.UTC(dueOn.getUTCFullYear(), dueOn.getUTCMonth(), dueOn.getUTCDate());
      return { d, due, days: Math.round((t - due) / (24 * 3600_000)) };
    })
    .filter((x) => x.days > 0)
    .sort((a, b) => b.days - a.days || b.d.open.cmp(a.d.open))
    .slice(0, limit)
    .map(({ d, due, days }) => ({ id: d.id, number: d.number, partyId: d.partyId, dueDate: new Date(due).toISOString().slice(0, 10), daysOverdue: days, open: d.open.toFixed(2) }));
}

export type OpenSummary = { open: string; openCount: number; overdue: string; overdueCount: number; dueIn7Days: string; dueIn7DaysCount: number };

/**
 * Totals of open documents as of `today` (a business date): all open, overdue (due
 * before today) and due within the next 7 days (today to today + 7). A document with
 * no due date is due on its document date, as the aging report counts it.
 */
export function summarizeOpen(docs: OpenDocument[], today: Date): OpenSummary {
  const day = 24 * 3600_000;
  const t = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  let open = new Prisma.Decimal(0);
  let overdue = new Prisma.Decimal(0);
  let soon = new Prisma.Decimal(0);
  let overdueCount = 0;
  let soonCount = 0;
  for (const d of docs) {
    open = open.add(d.open);
    const dueOn = d.dueDate ?? d.documentDate;
    const due = Date.UTC(dueOn.getUTCFullYear(), dueOn.getUTCMonth(), dueOn.getUTCDate());
    if (due < t) {
      overdue = overdue.add(d.open);
      overdueCount++;
    } else if (due <= t + 7 * day) {
      soon = soon.add(d.open);
      soonCount++;
    }
  }
  return { open: open.toFixed(2), openCount: docs.length, overdue: overdue.toFixed(2), overdueCount, dueIn7Days: soon.toFixed(2), dueIn7DaysCount: soonCount };
}
