import { HttpException, Injectable, Logger } from '@nestjs/common';
import { companyToday } from '@/common/utils/tenant-today';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { ReportsService } from '@/modules/reports/reports.service';
import { ToolRegistry } from '../ai/tools/tool-registry';
import { normalizeQuestion } from './normalize';
import type { SalesPeriod, TextShortcut } from './text-shortcuts';

export type ShortcutKey = 'snapshot' | 'low_stock' | 'revenue_today' | 'sales_week' | 'overdue' | 'unpaid';

/**
 * The questions that are a tap: WhatsApp's quick-reply buttons and the panel's suggestion chips
 * (ASSISTANT_SUGGESTIONS in the web app). Only the whole message counts.
 */
const EXACT: Record<string, ShortcutKey> = {
  snapshot: 'snapshot',
  'low stock': 'low_stock',
  'low stock alert': 'low_stock',
  'which products are low on stock': 'low_stock',
  revenue: 'revenue_today',
  'revenue details': 'revenue_today',
  'how are sales this week': 'sales_week',
  overdue: 'overdue',
  'which invoices are unpaid': 'unpaid',
};

const LIST_LIMIT = 10;
const TOP_CUSTOMERS = 5;
const DAY_MS = 86_400_000;

export function matchShortcut(text: string): ShortcutKey | null {
  // "low_stock" (a button id) normalizes to "low stock", as does the button's title.
  const key = normalizeQuestion(text.replace(/_/g, ' '));
  return Object.hasOwn(EXACT, key) ? EXACT[key]! : null;
}

type Row = Record<string, unknown>;

const rupees = (n: unknown) => `₹${Number(n ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const count = (n: unknown) => Number(n ?? 0).toLocaleString('en-IN');
const plural = (n: number, one: string) => `${count(n)} ${one}${n === 1 ? '' : 's'}`;

/**
 * Live figures for a tapped question, with no model call: the same read tools and reports the AI would use, so the
 * same permissions, store scope and plan limits apply. Returns null when the AI should answer instead: the person may
 * not see the data, the plan does not include the report, the books are not in rupees, or the read failed.
 */
@Injectable()
export class DataShortcutsService {
  private readonly logger = new Logger(DataShortcutsService.name);

  constructor(
    private readonly registry: ToolRegistry,
    private readonly reports: ReportsService,
    private readonly prisma: PrismaService,
  ) {}

  /** `bold` is how the channel writes bold: `*` on WhatsApp, `**` in the panel. */
  answer(key: ShortcutKey, user: RequestUser, featureFlags: Record<string, boolean>, bold: '*' | '**'): Promise<string | null> {
    if (key === 'revenue_today') return this.run(key, user, (companyId, b) => this.sales('revenue_today', user, companyId, featureFlags, b), bold);
    if (key === 'sales_week') return this.run(key, user, (companyId, b) => this.sales('sales_week', user, companyId, featureFlags, b), bold);
    if (key === 'snapshot') return this.run(key, user, (companyId, b) => this.sales('snapshot', user, companyId, featureFlags, b), bold);
    if (key === 'low_stock') return this.run(key, user, (companyId, b) => this.lowStock(user, companyId, featureFlags, b), bold);
    return this.run(key, user, (_companyId, b) => this.moneyDue(key, user, featureFlags, b), bold);
  }

  /** The same, for a typed question. */
  answerText(asked: TextShortcut, user: RequestUser, featureFlags: Record<string, boolean>, bold: '*' | '**'): Promise<string | null> {
    if (asked.key === 'stock_of') return this.run(asked.key, user, (companyId, b) => this.stockOf(asked.product, user, companyId, featureFlags, b), bold);
    if (asked.key === 'top_selling') return this.run(asked.key, user, (companyId, b) => this.topSelling(asked.days, user, companyId, featureFlags, b), bold);
    if (asked.key === 'sales') return this.run(asked.key, user, (companyId, b) => this.periodSales(asked.period, user, companyId, featureFlags, b), bold);
    return this.answer(asked.key, user, featureFlags, bold);
  }

  private async run(
    key: string,
    user: RequestUser,
    read: (companyId: string, b: (s: string) => string) => Promise<string | null>,
    bold: '*' | '**',
  ): Promise<string | null> {
    const companyId = user.companyId;
    if (!companyId) return null;
    try {
      const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { accountingCurrency: true } });
      if (regional && regional.accountingCurrency !== 'INR') return null;
      return await read(companyId, (s) => `${bold}${s}${bold}`);
    } catch (err) {
      if (!(err instanceof HttpException)) this.logger.warn(`Shortcut ${key} failed for company ${companyId}: ${(err as Error).message}`);
      return null;
    }
  }

  private tool(name: string, user: RequestUser, featureFlags: Record<string, boolean>) {
    return this.registry.listFor(user, featureFlags).find((t) => t.name === name);
  }

  private async lowStock(user: RequestUser, companyId: string, flags: Record<string, boolean>, b: (s: string) => string): Promise<string | null> {
    const tool = this.tool('low_stock', user, flags);
    if (!tool) return null;
    const rows = (await tool.handler({ user, companyId }, {})) as Row[];
    if (!Array.isArray(rows)) return null;
    if (rows.length === 0) return '✅ Nothing is at or below its minimum stock level.';
    const lines = rows.slice(0, LIST_LIMIT).map((r) => `- ${String(r.description ?? r.product_code)}: ${count(r.current_stock)} left (minimum ${count(r.min_stock_level)})`);
    const more = rows.length > LIST_LIMIT ? `\n+${count(rows.length - LIST_LIMIT)} more in the Stock overview.` : '';
    return `📦 ${b(`${plural(rows.length, 'item')} low on stock`)}\n${lines.join('\n')}${more}`;
  }

  private async sales(key: ShortcutKey, user: RequestUser, companyId: string, flags: Record<string, boolean>, b: (s: string) => string): Promise<string | null> {
    const tool = this.tool('sales_overview', user, flags);
    if (!tool) return null;
    // The company's own calendar day, as the reports count it. Weeks start on Monday.
    const today = await companyToday(this.prisma, companyId);
    const from = key === 'sales_week' ? new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * DAY_MS) : today;
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const o = (await tool.handler({ user, companyId }, { date_from: day(from), date_to: day(today) })) as Row;
    const orders = count(o.salesCount);
    const revenue = rupees(o.salesValue);
    if (key === 'revenue_today') return `💰 ${b('Sales today')}: ${revenue} from ${plural(Number(o.salesCount ?? 0), 'order')}.`;
    if (key === 'sales_week') return `📈 ${b('Sales this week')}: ${revenue} from ${plural(Number(o.salesCount ?? 0), 'order')}.`;
    // The app adds the quick-reply buttons; the first line is the one the snapshot always starts with.
    const lines = ['📊 Business Snapshot', `Orders today: ${orders}`, `Revenue today: ${revenue}`, `Low-stock items: ${count(o.lowStockCount)}`];
    if (o.overdueInvoiceCount !== undefined) lines.push(`Overdue invoices: ${count(o.overdueInvoiceCount)}`);
    return `${lines.join('\n')}\nReply anytime to drill into details.`;
  }

  /** One product by name or code. None, or more than one, is for the AI: it can ask which. */
  private async stockOf(product: string, user: RequestUser, companyId: string, flags: Record<string, boolean>, b: (s: string) => string): Promise<string | null> {
    const tool = this.tool('check_stock', user, flags);
    if (!tool) return null;
    let rows = (await tool.handler({ user, companyId }, { query: product })) as Row[];
    // "pens" for a product called "pen".
    if (rows.length === 0 && /[^s]s$/.test(product)) rows = (await tool.handler({ user, companyId }, { query: product.slice(0, -1) })) as Row[];
    if (rows.length !== 1) return null;
    const row = rows[0]!;
    const stock = row.currentStock ?? row.totalStock;
    if (stock === undefined) return null;
    const unit = row.uom ? ` ${String(row.uom)}` : '';
    const minimum = Number(row.minStockLevel ?? 0);
    const low = minimum > 0 && Number(stock) <= minimum ? `\n⚠️ At or below the minimum of ${count(minimum)}.` : '';
    return `📦 ${b(String(row.description ?? row.productCode))}: ${count(stock)}${unit} in stock.${low}`;
  }

  /** Only for someone with one store: the report ranks one store's sales, which is not "the business" otherwise. */
  private async topSelling(days: 7 | 30, user: RequestUser, companyId: string, flags: Record<string, boolean>, b: (s: string) => string): Promise<string | null> {
    const tool = this.tool('top_selling', user, flags);
    const shops = accessibleShopIds(user);
    // The report is for one warehouse. With several, it is the person's own, and the answer says which: a question the person can
    // still redirect ("top sellers at the other warehouse") goes to the assistant as before.
    if (!tool || shops.length === 0 || (shops.length > 1 && !user.shopId)) return null;
    const many = shops.length > 1;
    const rows = (await tool.handler({ user, companyId }, { days, limit: 5, ...(many ? { shop_id: user.shopId } : {}) })) as Row[];
    const at = many ? await this.shopName(user.shopId!) : '';
    if (rows.length === 0) return `Nothing went out${at} in the last ${days} days.`;
    const lines = rows.map((r, i) => `${i + 1}. ${String(r.description ?? r.product_code)}: ${count(r.total_issued_qty)}`);
    return `🏆 ${b(`Top sellers${at}, last ${days} days`)} (quantity issued)\n${lines.join('\n')}`;
  }

  /** " at Main warehouse", or nothing when the name cannot be read. */
  private async shopName(shopId: string): Promise<string> {
    const shop = await this.prisma.shop.findUnique({ where: { id: shopId }, select: { shopName: true } }).catch(() => null);
    return shop?.shopName ? ` at ${shop.shopName}` : '';
  }

  private async periodSales(period: SalesPeriod, user: RequestUser, companyId: string, flags: Record<string, boolean>, b: (s: string) => string): Promise<string | null> {
    if (period === 'today') return this.sales('revenue_today', user, companyId, flags, b);
    if (period === 'week') return this.sales('sales_week', user, companyId, flags, b);
    const tool = this.tool('sales_overview', user, flags);
    if (!tool) return null;
    const today = await companyToday(this.prisma, companyId);
    const year = today.getUTCFullYear();
    const month = today.getUTCMonth();
    const yesterday = new Date(today.getTime() - DAY_MS);
    const [from, to, label] =
      period === 'yesterday'
        ? [yesterday, yesterday, 'Sales yesterday']
        : period === 'month'
          ? [new Date(Date.UTC(year, month, 1)), today, 'Sales this month']
          : [new Date(Date.UTC(year, month - 1, 1)), new Date(Date.UTC(year, month, 0)), 'Sales last month'];
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const o = (await tool.handler({ user, companyId }, { date_from: day(from), date_to: day(to) })) as Row;
    return `💰 ${b(label)}: ${rupees(o.salesValue)} from ${plural(Number(o.salesCount ?? 0), 'order')}.`;
  }

  private async moneyDue(key: 'overdue' | 'unpaid', user: RequestUser, flags: Record<string, boolean>, b: (s: string) => string): Promise<string | null> {
    // As the sales_overview tool: reports permission, and the sales area not switched off for the assistant.
    if (!user.permissions.includes('report:view') || flags.sales === false) return null;
    const overdueOnly = key === 'overdue';
    const aging = await this.reports.customerAging(user, {
      show_overdue_only: overdueOnly,
      sort_by: overdueOnly ? 'overdueAmount' : 'totalOutstanding',
      limit: TOP_CUSTOMERS,
    });
    const s = aging.summary;
    const total = overdueOnly ? s.totalOverdue : s.totalOutstanding;
    if (!total) return overdueOnly ? '✅ No customer invoice is overdue.' : '✅ No customer owes you anything right now.';
    const lines = aging.items.map((c) => `- ${c.customerName}: ${rupees(overdueOnly ? c.overdueAmount : c.totalOutstanding)}`);
    const customers = aging.pagination.totalCount;
    const head = overdueOnly
      ? `⏰ ${b(`${rupees(total)} overdue`)} from ${plural(customers, 'customer')} (${plural(s.overdueInvoiceCount, 'invoice')})`
      : `🧾 ${b(`${rupees(total)} unpaid`)} from ${plural(customers, 'customer')}, of which ${rupees(s.totalOverdue)} is overdue`;
    const more = customers > lines.length ? `\n+${count(customers - lines.length)} more in the Aging report.` : '';
    return `${head}\n${lines.join('\n')}${more}`;
  }
}
