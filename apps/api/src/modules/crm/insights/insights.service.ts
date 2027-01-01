import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { managesShop } from '../access/crm-access';
import { LeadsService } from '../leads/leads.service';
import { LIMITS, timed } from '../report-builder/report-limits';
import { SavedReportsService } from '../report-builder/saved-reports.service';
import { assertFeature } from '../setup/crm-features';
import { checkRisk, forecastSales, patterns, regulars, stageCheck, worth, type Month, type Purchase } from './insights-math';

const DAY = 86_400_000;
/** An object, so a test can make them small. */
export const INSIGHT_LIMITS = { rows: 150_000, timeoutMs: 15_000 };
const TOO_SLOW = 'This takes too long to work out for this shop.';
const YEARS = 4 * 365;
const LISTED = 100;
const dayText = (date: Date) => date.toISOString().slice(0, 10);

/** What counts as a sale here: issued, and not taken over from an old system. */
const sale = (shopId: string) => Prisma.sql`i.shop_id = ${shopId}::uuid AND i.status NOT IN ('DRAFT', 'VOID') AND NOT i.is_opening`;
/** In the books' own currency, less what was credited. */
const NET = Prisma.sql`(i.total_value - i.credited_value) * coalesce(i.fx_rate_used, 1)`;
const NOBODY = Prisma.sql`JOIN customers c ON c.id = i.customer_id AND c.customer_code <> 'WALK-IN'`;

/** Estimates for one shop (#1098), for whoever manages it. Sales and deals only: what people wrote is never read. */
@Injectable()
export class InsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly reports: SavedReportsService,
  ) {}

  async of(user: RequestUser, shopId: string) {
    if (user.apiKeyId || user.supportSessionId) throw new ForbiddenException('This is not for API keys or support access');
    const { scope, setup } = await this.leads.open(user);
    assertFeature(setup, 'insights');
    // Customers and what they bought are shop data and sales figures.
    if (!holdsPermission(user.permissions, 'shop:read') || !holdsPermission(user.permissions, 'report:view')) throw new ForbiddenException('You may not see the sales of customers');
    if (!managesShop(scope, shopId) || !(await this.prisma.shop.count({ where: { id: shopId, companyId: scope.companyId } }))) throw new ForbiddenException('You do not manage this shop');
    const date = await companyToday(this.prisma, scope.companyId);
    const today = Math.round(date.getTime() / DAY);
    const since = today - YEARS;

    // Heavy work waits its turn with the reports, so that it never crowds out the counter.
    const read = await this.reports.slot(LIMITS.waitMs, () => timed(this.prisma, INSIGHT_LIMITS.timeoutMs, async (tx) => ({
      months: await this.months(tx, shopId, date),
      purchases: this.few(await tx.$queryRaw<Purchase[]>`
        SELECT i.customer_id AS "customerId", (i.invoice_date - date '1970-01-01')::int AS day, sum(${NET})::float8 AS value
        FROM invoice_header i ${NOBODY} WHERE ${sale(shopId)} AND i.kind = 'INVOICE' AND i.credited_value < i.total_value AND i.invoice_date >= ${dayText(new Date(since * DAY))}::date AND i.invoice_date <= ${dayText(date)}::date
        GROUP BY 1, 2 LIMIT ${INSIGHT_LIMITS.rows + 1}`),
      lines: this.few(await tx.$queryRaw<(Purchase & { category: string })[]>`
        WITH sold AS (SELECT i.id, i.customer_id, i.invoice_date, i.sales_order_id, i.delivery_note_id FROM invoice_header i ${NOBODY} WHERE ${sale(shopId)} AND i.kind = 'INVOICE' AND i.credited_value < i.total_value AND i.invoice_date >= ${dayText(new Date((today - 730) * DAY))}::date AND i.invoice_date <= ${dayText(date)}::date)
        SELECT customer_id AS "customerId", (invoice_date - date '1970-01-01')::int AS day, category, 0::float8 AS value FROM (
          SELECT s.customer_id, s.invoice_date, p.category FROM sold s JOIN invoice_items ii ON ii.invoice_id = s.id JOIN products p ON p.id = ii.product_id
          UNION SELECT s.customer_id, s.invoice_date, p.category FROM sold s JOIN sales_order_items soi ON soi.so_header_id = s.sales_order_id JOIN products p ON p.id = soi.product_id WHERE s.delivery_note_id IS NULL
        ) bought LIMIT ${INSIGHT_LIMITS.rows + 1}`),
      closed: setup.features.deals ? await tx.$queryRaw<{ pipelineKey: string; stageKey: string; closed: number; won: number }[]>`
        SELECT d.pipeline_key AS "pipelineKey", e.stage_key AS "stageKey", count(DISTINCT d.id)::int AS closed, count(DISTINCT d.id) FILTER (WHERE d.stage_kind = 'WON')::int AS won
        FROM crm_deals d JOIN crm_deal_events e ON e.deal_id = d.id AND e.stage_kind = 'OPEN'
        WHERE d.company_id = ${scope.companyId}::uuid AND d.deleted_at IS NULL AND d.shop_id = ${shopId}::uuid AND d.stage_kind <> 'OPEN' GROUP BY 1, 2` : [],
    }), TOO_SLOW));

    const spent = new Map<string, number>();
    for (const one of read.purchases) if (one.day > today - 365) spent.set(one.customerId, (spent.get(one.customerId) ?? 0) + one.value);
    const risky = regulars(read.purchases, today).filter((one) => one.atRisk).sort((a, b) => (spent.get(b.customerId) ?? 0) - (spent.get(a.customerId) ?? 0));
    const listed = risky.slice(0, LISTED);
    const customers = new Map((await this.prisma.customer.findMany({ where: { id: { in: listed.map((one) => one.customerId) } }, select: { id: true, customerName: true, phone: true } })).map((one) => [one.id, one]));
    return {
      sales: forecastSales(read.months, dayText(date).slice(0, 7)),
      stages: setup.features.deals ? setup.pipelines.filter((one) => one.active).map((pipeline) => ({ name: pipeline.name, stages: stageCheck(pipeline.stages.filter((one) => one.active && one.kind === 'OPEN').map(({ key, name, chance }) => ({ key, name, chance })), read.closed.filter((one) => one.pipelineKey === pipeline.key)) })) : [],
      risk: {
        total: risky.length,
        customers: listed.flatMap((one) => {
          const row = customers.get(one.customerId);
          return row ? [{ id: row.id, name: row.customerName, phone: row.phone, usualGap: one.usualGap, away: one.away, lastYear: Math.round(spent.get(one.customerId) ?? 0) }] : [];
        }),
        check: checkRisk(read.purchases, today),
      },
      worth: worth(read.purchases, today, since),
      patterns: patterns(read.lines, today),
    };
  }

  private few<T>(rows: T[]): T[] {
    if (rows.length > INSIGHT_LIMITS.rows) throw new BadRequestException('This shop has too many sales to work this out here.');
    return rows;
  }

  /** The sales of each whole month, the oldest first; a month without any is there with nothing. The running month is not. */
  private async months(tx: Prisma.TransactionClient, shopId: string, today: Date): Promise<Month[]> {
    const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 30, 1));
    const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    const rows = await tx.$queryRaw<Month[]>`
      SELECT to_char(i.invoice_date, 'YYYY-MM') AS month, sum(${NET})::float8 AS value FROM invoice_header i
      WHERE ${sale(shopId)} AND i.invoice_date >= ${dayText(first)}::date AND i.invoice_date < ${dayText(end)}::date GROUP BY 1`;
    const sums = new Map(rows.map((row) => [row.month, row.value]));
    return Array.from({ length: 30 }, (_, i) => {
      const month = dayText(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i, 1))).slice(0, 7);
      return { month, value: Math.round((sums.get(month) ?? 0) * 100) / 100 };
    });
  }
}
