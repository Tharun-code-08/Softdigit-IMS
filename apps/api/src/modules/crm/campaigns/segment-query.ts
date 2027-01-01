import { Prisma } from '@prisma/client';
import type { SegmentCondition, SegmentDefinition } from './segment-definition';

export type SegmentCustomer = { id: string; name: string; phone: string | null };

/** What counts as a sale: issued, not taken over from an old system, and not credited in full. */
const SALE = Prisma.sql`i.customer_id = c.id AND i.status NOT IN ('DRAFT', 'VOID') AND i.kind = 'INVOICE' AND NOT i.is_opening AND i.credited_value < i.total_value`;

/**
 * Whether an invoice has a line of this category. As in the sales reports: an invoice for a whole order counts the
 * order's lines, one for a delivery note or without an order its own.
 */
export const withLine = (category: string) => Prisma.sql`(
  EXISTS (SELECT 1 FROM invoice_items ii JOIN products p ON p.id = ii.product_id WHERE ii.invoice_id = i.id AND lower(p.category) = lower(${category}))
  OR (i.delivery_note_id IS NULL AND EXISTS (SELECT 1 FROM sales_order_items soi JOIN products p ON p.id = soi.product_id WHERE soi.so_header_id = i.sales_order_id AND lower(p.category) = lower(${category}))))`;

function condition(one: SegmentCondition, companyId: string, today: Date): Prisma.Sql {
  const since = (days: number) => new Date(today.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  switch (one.kind) {
    case 'bought': {
      const line = one.category ? Prisma.sql`AND ${withLine(one.category)}` : Prisma.empty;
      const bought = Prisma.sql`EXISTS (SELECT 1 FROM invoice_header i WHERE ${SALE} AND i.invoice_date >= ${since(one.days)}::date ${line})`;
      return one.not ? Prisma.sql`NOT ${bought}` : bought;
    }
    case 'spent':
      // In the books' own currency.
      return Prisma.sql`(SELECT coalesce(sum((i.total_value - i.credited_value) * coalesce(i.fx_rate_used, 1)), 0) FROM invoice_header i WHERE ${SALE} AND i.invoice_date >= ${since(one.days)}::date) >= ${one.atLeast}`;
    case 'city':
      return Prisma.sql`lower(trim(c.city)) = ANY(${one.anyOf.map((city) => city.toLowerCase())}::text[])`;
    case 'group':
      return Prisma.sql`c.customer_group_id = ANY(${one.ids}::uuid[])`;
    case 'points':
      return Prisma.sql`EXISTS (SELECT 1 FROM crm_leads l JOIN crm_contacts ct ON ct.id = l.contact_id WHERE l.company_id = ${companyId}::uuid AND l.deleted_at IS NULL AND l.shop_id = c.shop_id AND ct.customer_id = c.id AND l.points >= ${one.atLeast})`;
    case 'field':
      // A field with several values is a list; any one of them will do.
      return Prisma.sql`(lower(c.custom_fields ->> ${one.key}::text) = ANY(${one.anyOf.map((word) => word.toLowerCase())}::text[]) OR (jsonb_typeof(c.custom_fields -> ${one.key}::text) = 'array' AND (c.custom_fields -> ${one.key}::text) ?| ${one.anyOf}::text[]))`;
  }
}

/** The customers of a shop who fit all conditions, at most `most`. Never the walk-in customer, who is nobody. */
export function segmentCustomers(tx: Prisma.TransactionClient, at: { companyId: string; shopId: string; today: Date; most: number }, { all }: SegmentDefinition): Promise<SegmentCustomer[]> {
  return tx.$queryRaw<SegmentCustomer[]>`
    SELECT c.id, c.customer_name AS name, c.phone
    FROM customers c
    WHERE c.shop_id = ${at.shopId}::uuid AND c.is_active AND c.customer_code <> 'WALK-IN'
      AND ${Prisma.join(all.map((one) => condition(one, at.companyId, at.today)), ' AND ')}
    ORDER BY c.created_at, c.id
    LIMIT ${at.most}`;
}
