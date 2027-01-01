import { Prisma, type CrmCareRule } from '@prisma/client';
import { withLine } from '../campaigns/segment-query';
import { ASK_AGAIN_DAYS, LATE_DAYS, type CareKind } from './care-kinds';

export type Due = { key: string; customerId: string; about: string; aboutDate: Date | null };

const day = (date: Date) => date.toISOString().slice(0, 10);
const plus = (date: Date, days: number) => day(new Date(date.getTime() + days * 86_400_000));

/**
 * Who a rule has something for today, and has not found before. A rule that looks back starts with the sales whose
 * day comes after it was switched on: nobody is written to about an old sale because a rule is new.
 */
export function dueFor(tx: Prisma.TransactionClient, rule: CrmCareRule, today: Date, since: Date, most: number, timeZone: string): Promise<Due[]> {
  const fresh = (key: Prisma.Sql) => Prisma.sql`NOT EXISTS (SELECT 1 FROM crm_care_items had WHERE had.rule_id = ${rule.id}::uuid AND had.source_key = ${key})`;
  const customer = Prisma.sql`JOIN customers c ON c.id = found.customer_id AND c.shop_id = ${rule.shopId}::uuid AND c.is_active AND c.customer_code <> 'WALK-IN'`;
  const take = (found: Prisma.Sql) => tx.$queryRaw<Due[]>`
    SELECT found.key, found.customer_id AS "customerId", found.about, found.about_date AS "aboutDate"
    FROM (${found}) found ${customer} WHERE ${fresh(Prisma.sql`found.key`)} ORDER BY found.about_date, found.key LIMIT ${most}`;

  // The first sale day whose day has come after the start, and not long ago.
  const start = day(new Date(Math.max(since.getTime(), today.getTime() - LATE_DAYS * 86_400_000)));
  const [from, to] = [plus(new Date(start), -rule.days), plus(today, -rule.days)];
  const sale = Prisma.sql`i.shop_id = ${rule.shopId}::uuid AND i.status NOT IN ('DRAFT', 'VOID') AND i.kind = 'INVOICE' AND NOT i.is_opening AND i.credited_value < i.total_value`;
  const ofCategory = rule.category ? Prisma.sql`AND ${withLine(rule.category)}` : Prisma.empty;

  // One message for all that ends or was bought on one day, however many pieces it was.
  const more = Prisma.sql`CASE WHEN count(*) > 1 THEN ' and ' || (count(*) - 1) || ' more' ELSE '' END`;
  switch (rule.kind as CareKind) {
    case 'WARRANTY':
      return take(Prisma.sql`
        SELECT s.customer_id::text || ':' || s.warranty_end::text AS key, s.customer_id, min(p.description || ' (' || s.serial || ')') || ${more} AS about, s.warranty_end AS about_date
        FROM serial_numbers s JOIN products p ON p.id = s.product_id
        WHERE s.company_id = ${rule.companyId}::uuid AND s.status = 'SOLD' AND s.customer_id IS NOT NULL AND s.warranty_end >= ${day(today)}::date AND s.warranty_end <= ${plus(today, rule.days)}::date
          AND (${rule.category}::text = '' OR lower(p.category) = lower(${rule.category}))
        GROUP BY s.customer_id, s.warranty_end`);
    case 'RENEWAL':
      return take(Prisma.sql`
        SELECT s.id::text || ':' || s.end_date::text AS key, s.customer_id, s.subscription_number AS about, s.end_date AS about_date
        FROM customer_subscriptions s
        WHERE s.shop_id = ${rule.shopId}::uuid AND s.status = 'ACTIVE' AND s.end_date >= ${day(today)}::date AND s.end_date <= ${plus(today, rule.days)}::date`);
    case 'BIRTHDAY':
      // Of this year or the next, for the days around New Year. The 29th of February is the 28th in other years.
      return take(Prisma.sql`
        SELECT k.customer_id::text || ':' || b.on_day::text AS key, k.customer_id, min(k.name) || ${more} AS about, b.on_day AS about_date
        FROM crm_contacts k CROSS JOIN (VALUES (${today.getUTCFullYear()}::int), (${today.getUTCFullYear() + 1}::int)) years(y)
        CROSS JOIN LATERAL (SELECT CASE WHEN k.birth_month = 2 THEN LEAST(make_date(y, 2, 1) + (k.birth_day - 1), make_date(y, 3, 1) - 1) ELSE make_date(y, k.birth_month, k.birth_day) END AS on_day) b
        WHERE k.company_id = ${rule.companyId}::uuid AND k.shop_id = ${rule.shopId}::uuid AND k.customer_id IS NOT NULL AND k.birth_day IS NOT NULL AND k.birth_month IS NOT NULL
          AND b.on_day >= ${day(today)}::date AND b.on_day <= ${plus(today, rule.days)}::date
        GROUP BY k.customer_id, b.on_day`);
    case 'REPEAT':
      // Counted from the last time: whoever bought it again meanwhile is not reminded.
      return take(Prisma.sql`
        SELECT i.customer_id::text || ':' || max(i.invoice_date)::text AS key, i.customer_id, ${rule.category || 'your last purchase'}::text AS about, max(i.invoice_date) AS about_date
        FROM invoice_header i WHERE ${sale} ${ofCategory}
        GROUP BY i.customer_id HAVING max(i.invoice_date) >= ${from}::date AND max(i.invoice_date) <= ${to}::date`);
    case 'FEEDBACK':
      return take(Prisma.sql`
        SELECT DISTINCT ON (i.customer_id) i.id::text AS key, i.customer_id, i.invoice_number AS about, i.invoice_date AS about_date
        FROM invoice_header i WHERE ${sale} AND i.invoice_date >= ${from}::date AND i.invoice_date <= ${to}::date ${ofCategory}
          AND NOT EXISTS (SELECT 1 FROM crm_care_items had WHERE had.rule_id = ${rule.id}::uuid AND had.customer_id = i.customer_id AND had.created_at >= ${plus(today, -ASK_AGAIN_DAYS)}::date)
        ORDER BY i.customer_id, i.invoice_date DESC, i.id`);
    case 'SOLVED': {
      // Each time a ticket is solved is asked about once. One that was opened again meanwhile is not.
      const solved = Prisma.sql`(t.solved_at AT TIME ZONE ${timeZone})::date`;
      return take(Prisma.sql`
        SELECT t.id::text || ':' || floor(extract(epoch FROM t.solved_at) * 1000)::bigint::text AS key, t.customer_id, 'ticket ' || coalesce(t.number::text, '') AS about, ${solved} AS about_date
        FROM crm_complaints t
        WHERE t.shop_id = ${rule.shopId}::uuid AND t.state = 'SOLVED' AND t.customer_id IS NOT NULL AND ${solved} >= ${from}::date AND ${solved} <= ${to}::date`);
    }
    default:
      return take(Prisma.sql`
        SELECT i.customer_id::text || ':' || i.invoice_date::text AS key, i.customer_id, min(i.invoice_number) || ${more} AS about, i.invoice_date AS about_date
        FROM invoice_header i WHERE ${sale} AND i.invoice_date >= ${from}::date AND i.invoice_date <= ${to}::date ${ofCategory}
        GROUP BY i.customer_id, i.invoice_date`);
  }
}
