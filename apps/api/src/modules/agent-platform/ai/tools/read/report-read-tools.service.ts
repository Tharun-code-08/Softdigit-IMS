import { Injectable, OnModuleInit, Inject, Optional } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { GstSummaryService } from '@/modules/reports/gst-summary.service';
import { ReportsService } from '@/modules/reports/reports.service';
import { SubscriptionService } from '@/modules/billing/subscription.service';
import { ToolRegistry } from '../tool-registry';
import { fitForModel } from './fit-for-model';
import { PartyFinderService } from '../party-finder.service';
import { ProductFinderService, productIdOf } from '../product-finder.service';

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

const DATES = {
  date_from: { type: 'string', description: 'YYYY-MM-DD. Leave out for the last 30 days.' },
  date_to: { type: 'string', description: 'YYYY-MM-DD' },
  shop_id: { type: 'string', description: 'Warehouse or store id from the warehouses tool. Leave out for all the user can see.' },
} as const;

/**
 * Report tools for the AI chat: money owed to and by the business, GST, stock movements, receipts and issues, margins and
 * slow stock. Each is a thin wrapper over the report the app already has, called as the person asking, so the shop scope,
 * the subscription check and the company's calendar day are the report's own. The permission is the one its page needs
 * (report:view). The two reports that are Plus-only on the page (supplier payables, returns) check the same plan feature
 * here, because the page's plan guard sits on the route, not in the service.
 *
 * Results are cut to fit what the model can read (see fitForModel): a long list is shown whole or marked as cut, never
 * left to be chopped mid-row.
 */
@Injectable()
export class ReportReadToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly reports: ReportsService,
    private readonly gst: GstSummaryService,
    private readonly subscriptions: SubscriptionService,
    @Optional() @Inject(ProductFinderService) private readonly finder: ProductFinderService | null = null,
    @Optional() @Inject(PartyFinderService) private readonly parties: PartyFinderService | null = null,
  ) {}

  /** The customer's name as it is on file, when what was said means one ("aasha store", a phone number); else the words as said. */
  private async customerName(user: RequestUser, said: string | undefined): Promise<string | undefined> {
    if (!said || !this.parties) return said;
    const found = await this.parties.customer(user, said);
    return 'clarify' in found ? said : found.customerName;
  }

  /** The report page's Plus-only gate (enterprise reports), for the tools that mirror it. */
  private async requirePlus(user: RequestUser): Promise<void> {
    if (user.companyId) await this.subscriptions.assertFeature(user.companyId, 'enterprise_reports');
  }

  onModuleInit(): void {
    this.registry.register({
      name: 'customer_dues',
      description:
        'What customers owe: total outstanding and overdue per customer, oldest and riskiest first. Use for "who owes us money", "overdue payments", "how much does X owe".',
      inputSchema: {
        type: 'object',
        properties: {
          customer_name: { type: 'string', description: 'Part of a customer name' },
          overdue_only: { type: 'boolean' },
          shop_id: DATES.shop_id,
        },
      },
      requiredPermission: 'report:view',
      featureFlag: 'sales',
      handler: async ({ user }, input) =>
        fitForModel(
          await this.reports.customerAging(user, {
            shop_id: str(input.shop_id),
            customer_name: await this.customerName(user, str(input.customer_name)),
            show_overdue_only: bool(input.overdue_only),
            sort_by: 'overdueAmount',
            limit: 25,
          }),
        ),
    });

    this.registry.register({
      name: 'supplier_payables',
      description: 'What the business owes suppliers: billed, paid, debit notes and outstanding per supplier. Use for "what do we owe suppliers", "payables".',
      inputSchema: { type: 'object', properties: { shop_id: DATES.shop_id } },
      requiredPermission: 'report:view',
      featureFlag: 'purchase',
      handler: async ({ user }, input) => {
        await this.requirePlus(user);
        return fitForModel(await this.reports.outstanding(user, 'supplier', str(input.shop_id), 1, 100));
      },
    });

    this.registry.register({
      name: 'returns_report',
      description: 'Returned items in a period: customer returns (sales) or returns to suppliers (purchase), with quantity and value.',
      inputSchema: {
        type: 'object',
        properties: { kind: { type: 'string', enum: ['sales', 'purchase'] }, ...DATES },
        required: ['kind'],
      },
      requiredPermission: 'report:view',
      handler: async ({ user }, input) => {
        await this.requirePlus(user);
        const kind = input.kind === 'purchase' ? 'purchase' : 'sales';
        return fitForModel(
          await this.reports.returnsReport(user, kind, {
            shop_id: str(input.shop_id),
            date_from: str(input.date_from),
            date_to: str(input.date_to),
            limit: 100,
          }),
        );
      },
    });

    this.registry.register({
      name: 'gst_summary',
      description:
        'GST for a period: tax charged on sales by rate, CGST/SGST/IGST, credit-note reversals and the net. A basis for the return, not a filing. Both dates are needed.',
      inputSchema: {
        type: 'object',
        properties: { from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' }, shop_id: DATES.shop_id },
        required: ['from', 'to'],
      },
      requiredPermission: 'report:view',
      featureFlag: 'sales',
      handler: async ({ user }, input) => fitForModel(await this.gst.summary(user, str(input.from) ?? '', str(input.to) ?? '', str(input.shop_id))),
    });

    this.registry.register({
      name: 'stock_movements',
      description:
        'The stock ledger: every receipt, issue, sale, transfer and adjustment that moved stock, newest first. Use for "why did this stock change", "history of product X". Pass product_id (from search_products) for one product.',
      inputSchema: { type: 'object', properties: { product_id: { type: 'string' }, ...DATES } },
      requiredPermission: 'report:view',
      featureFlag: 'stock',
      // Without a store it is every store of the person, also for one product. Each row names its own.
      handler: async ({ user }, input) =>
        fitForModel(
          await this.reports.stockLedger(
            user,
            await productIdOf(this.finder, user, input.product_id),
            str(input.date_from),
            str(input.date_to),
            str(input.shop_id),
            { page: 1, limit: 40 },
            true,
          ),
        ),
    });

    this.registry.register({
      name: 'goods_receipts',
      description: 'Goods receipts (stock coming in from suppliers) in a period: GR number, supplier, status and quantities.',
      inputSchema: {
        type: 'object',
        properties: { gr_number: { type: 'string' }, status: { type: 'string' }, product_id: { type: 'string' }, ...DATES },
      },
      requiredPermission: 'report:view',
      featureFlag: 'purchase',
      handler: async ({ user }, input) =>
        fitForModel(
          await this.reports.grRegister(
            user,
            {
              date_from: str(input.date_from),
              date_to: str(input.date_to),
              shop_id: str(input.shop_id),
              gr_number: str(input.gr_number),
              status: str(input.status),
              product_id: await productIdOf(this.finder, user, input.product_id),
            },
            { page: 1, limit: 40 },
          ),
        ),
    });

    this.registry.register({
      name: 'goods_issues',
      description: 'Goods issues (stock going out: damage, usage, samples, write-offs) in a period, with reason and quantities.',
      inputSchema: { type: 'object', properties: { reason: { type: 'string' }, ...DATES } },
      requiredPermission: 'report:view',
      featureFlag: 'stock',
      handler: async ({ user }, input) =>
        fitForModel(
          await this.reports.giRegister(user, str(input.date_from), str(input.date_to), str(input.shop_id), {
            page: 1,
            limit: 40,
            reason: str(input.reason),
          }),
        ),
    });

    this.registry.register({
      name: 'product_margins',
      description: 'Revenue, cost, profit and margin per product for a period. Use for "most profitable products", "what loses money".',
      inputSchema: {
        type: 'object',
        properties: {
          loss_only: { type: 'boolean' },
          sort_by: { type: 'string', enum: ['profit', 'margin', 'revenue'] },
          category: { type: 'string' },
          ...DATES,
        },
      },
      requiredPermission: 'report:view',
      featureFlag: 'sales',
      handler: async ({ user }, input) =>
        fitForModel(
          await this.reports.productProfitability(user, {
            shop_id: str(input.shop_id),
            date_from: str(input.date_from),
            date_to: str(input.date_to),
            category: str(input.category),
            show_loss_only: bool(input.loss_only),
            sort_by: input.sort_by === 'margin' || input.sort_by === 'revenue' ? input.sort_by : 'profit',
            limit: 25,
          }),
        ),
    });

    this.registry.register({
      name: 'dead_stock',
      description: 'Products with stock that have not sold for N days (default 90), with the cash tied up. Use for "slow movers", "what is stuck".',
      inputSchema: {
        type: 'object',
        properties: { days_unsold: { type: 'number' }, category: { type: 'string' }, shop_id: DATES.shop_id },
      },
      requiredPermission: 'report:view',
      featureFlag: 'stock',
      handler: async ({ user }, input) =>
        fitForModel(
          await this.reports.deadStock(user, {
            shop_id: str(input.shop_id),
            category: str(input.category),
            days_unsold: Math.min(Math.max(Math.trunc(num(input.days_unsold) ?? 90), 1), 3650),
            sort_by: 'stockValue',
            limit: 25,
          }),
        ),
    });
  }
}
