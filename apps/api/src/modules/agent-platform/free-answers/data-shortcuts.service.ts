import { HttpException, Injectable, Logger } from '@nestjs/common';
import { companyToday } from '@/common/utils/tenant-today';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { ReportsService } from '@/modules/reports/reports.service';
import { ToolRegistry } from '../ai/tools/tool-registry';
import { normalizeQuestion } from './normalize';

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
  async answer(key: ShortcutKey, user: RequestUser, featureFlags: Record<string, boolean>, bold: '*' | '**'): Promise<string | null> {
    const companyId = user.companyId;
    if (!companyId) return null;
    try {
      const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { accountingCurrency: true } });
      if (regional && regional.accountingCurrency !== 'INR') return null;
      const b = (s: string) => `${bold}${s}${bold}`;
      if (key === 'low_stock') return await this.lowStock(user, companyId, featureFlags, b);
      if (key === 'overdue' || key === 'unpaid') return await this.moneyDue(key, user, featureFlags, b);
      return await this.sales(key, user, companyId, featureFlags, b);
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
