import { Processor, WorkerHost } from '@nestjs/bullmq';
import { HttpException, Logger } from '@nestjs/common';
import {
  ChannelLinkStatus,
  ChatChannel,
  ChatMessageStatus,
  ConversationStatus,
  MessageDirection,
  type Conversation,
  type UserChannelLink,
} from '@prisma/client';
import { Job, UnrecoverableError } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import { ReportsService } from '@/modules/reports/reports.service';
import { WhatsAppAdapter } from '../channels/whatsapp/whatsapp.adapter';
import { LinkService } from '../link/link.service';
import {
  NOTIFICATION_QUEUE,
  type DailySummaryJob,
  type LowStockAlertJob,
  type NotificationJob,
  type OverduePaymentJob,
} from './notification-jobs';
import { NotificationPrefsService } from './notification-prefs.service';
import { dailySummaryText, lowStockText, overdueText, pick } from './notification-messages';
import { businessDate } from '../ai/tools/business-date';
import { runJobAsCompany } from '../../../common/tenant/job-tenant';

type TemplateParam = { type: 'text'; text: string };
type TemplateComponent = { type: string; parameters?: TemplateParam[] };

type NotificationPayload =
  | { kind: 'text'; body: string }
  /** `text` is sent instead of the template when the person has written to us recently enough (Meta's 24 hours). */
  | { kind: 'template'; name: string; components: TemplateComponent[]; text: string };

/** A little under Meta's 24 hours, so a message queued at the edge is not refused. */
const FREE_TEXT_WINDOW_MS = 23 * 60 * 60 * 1000;

/** Meta refuses a template value with a line break, a tab or a run of spaces (#132018). */
function p(text: string): TemplateParam {
  return { type: 'text', text: String(text).replace(/\s+/g, ' ').trim().slice(0, 900) };
}

/**
 * Meta refuses a template whose header, wording plus value, runs past 60 characters (#132005 "Translated text too
 * long"). The longest approved summary header is "{{1}}: your day in numbers 📊" (docs/whatsapp-templates.md), which
 * leaves about 36 for the value, so a longer company or person name is shortened to 32 with an ellipsis.
 */
const HEADER_VALUE_MAX = 32;

function headerParam(text: string): TemplateParam {
  const { text: clean } = p(text);
  const chars = Array.from(clean);
  if (chars.length <= HEADER_VALUE_MAX) return { type: 'text', text: clean };
  return { type: 'text', text: `${chars.slice(0, HEADER_VALUE_MAX - 1).join('').trimEnd()}…` };
}

/** "Fri, 11 Dec" for the business day "2026-12-11". */
function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function num(value: unknown, fallback = '0'): string {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? String(n) : fallback;
}

function amount(value: unknown): string {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n.toLocaleString('en-IN') : String(value ?? '0');
}

/**
 * Processes scheduled notification jobs: daily summary, low-stock alert, and
 * overdue-payment reminder. Each job sends one WhatsApp message to every active
 * linked user in the company. Failures for one user don't block others.
 *
 * If the WhatsApp adapter is unconfigured, the job throws UnrecoverableError
 * (no retry storms). If feature flags disable notifications for a company the
 * job is silently skipped per user.
 *
 * The figures are read from `ReportsService` through its own return types (no casts), so a report that
 * renames or drops a key breaks the build instead of quietly sending zeros. Each message says what the
 * report it points at says:
 * - daily summary: orders, revenue and low stock are the Analytics Overview's for yesterday (revenue is the
 *   value of the orders that were not cancelled, as in the Executive Summary), overdue invoices is the
 *   Customer Aging report's count;
 * - overdue reminder: customers, total and oldest age are the Customer Aging cards;
 * - low-stock alert: the Low Stock report's rows.
 */
@Processor(NOTIFICATION_QUEUE)
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly links: LinkService,
    private readonly adapter: WhatsAppAdapter,
    private readonly notifPrefs: NotificationPrefsService,
  ) {
    super();
  }

  /** Runs as the company the notification is for (#239); every job kind carries it. */
  process(job: Job<NotificationJob>) {
    return runJobAsCompany(`notification ${job.name}`, () => job.data?.companyId, () => this.handle(job), this.logger);
  }

  private async handle(job: Job<NotificationJob>): Promise<{ sent: number }> {
    if (!this.adapter.isConfigured()) {
      throw new UnrecoverableError('WhatsApp adapter not configured; notification skipped');
    }

    const { type, companyId } = job.data;
    const activeLinks = await this.activeLinks(companyId);
    if (activeLinks.length === 0) return { sent: 0 };

    let sent = 0;
    for (const link of activeLinks) {
      try {
        const user = await this.links.buildRequestUser(link);
        if (!user) continue;
        // These are report data; only users who may view reports get them.
        if (!user.permissions.includes('*') && !user.permissions.includes('report:view')) continue;

        const userName = await this.resolveUserName(user.id);
        const companyName = await this.resolveCompanyName(link.companyId);

        // Respect per-user notification preferences stored in link metadata.
        if (type === 'daily_summary' && !this.notifPrefs.isDailySummaryEnabled(link)) continue;
        if (type === 'low_stock_alert' && !this.notifPrefs.isLowStockEnabled(link)) continue;
        if (type === 'overdue_payment' && !this.notifPrefs.isOverduePaymentEnabled(link)) continue;

        let payload: NotificationPayload | null = null;
        if (type === 'daily_summary') {
          payload = await this.buildDailySummary(job.data as DailySummaryJob, user as never, userName, companyName);
        } else if (type === 'low_stock_alert') {
          payload = await this.buildLowStockAlert(job.data as LowStockAlertJob, user as never, userName, companyName);
        } else if (type === 'overdue_payment') {
          payload = await this.buildOverduePayment(job.data as OverduePaymentJob, user as never, userName, companyName);
        }

        if (payload) {
          await this.sendToLink(link, payload, type);
          sent++;
        }
      } catch (err) {
        this.logger.warn(
          `Notification ${type} for link ${link.id} failed: ${(err as Error).message}`,
        );
      }
    }
    return { sent };
  }

  private async buildDailySummary(
    _job: DailySummaryJob,
    user: Parameters<ReportsService['analyticsOverview']>[0],
    userName: string,
    companyName: string,
  ): Promise<NotificationPayload | null> {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yStr = businessDate(yesterday);

    const overview = await this.allowed(() => this.reports.analyticsOverview(user, { date_from: yStr, date_to: yStr }));
    if (!overview) return null;
    // Only the card's total is needed, so one customer row is enough (overdue customers only, as the reminder asks).
    const aging = await this.allowed(() => this.reports.customerAging(user, { show_overdue_only: true, limit: 1 }));
    if (!aging) return null;

    // Template: header={{1}}=companyName; body {{1}}=date, {{2}}=orders, {{3}}=revenue, {{4}}=lowStock, {{5}}=overdue
    return {
      kind: 'template',
      // More approved wordings can be listed in WHATSAPP_SUMMARY_TEMPLATES; each takes the same values.
      name: pick(this.summaryTemplates(), `${yStr}:${user.companyId}`),
      text: dailySummaryText(
        {
          name: userName,
          company: companyName,
          day: dayLabel(yStr),
          orders: Number(overview.salesOrderCount ?? 0),
          revenue: amount(overview.salesValue),
          lowStock: Number(overview.lowStockCount ?? 0),
          overdue: Number(aging.summary.overdueInvoiceCount ?? 0),
        },
        `${yStr}:${user.id}`,
      ),
      components: [
        {
          type: 'header',
          parameters: [headerParam(companyName)],
        },
        {
          type: 'body',
          parameters: [
            p(dayLabel(yStr)),
            p(num(overview.salesOrderCount)),
            p(amount(overview.salesValue)),
            p(num(overview.lowStockCount)),
            p(num(aging.summary.overdueInvoiceCount)),
          ],
        },
      ],
    };
  }

  private async buildLowStockAlert(
    _job: LowStockAlertJob,
    user: Parameters<ReportsService['lowStock']>[0],
    userName: string,
    companyName: string,
  ): Promise<NotificationPayload | null> {
    const items = await this.allowed(() => this.reports.lowStock(user));
    // Asked without paging, the report answers with the plain list.
    if (!items || !Array.isArray(items) || items.length === 0) return null;

    const MAX_LINES = 5;
    const shown = items.slice(0, MAX_LINES);
    const more = items.length - MAX_LINES;
    const lines = shown.map(
      (r) => `• ${r.description || r.product_code || 'Unknown'}: ${r.current_stock} (min ${r.min_stock_level})`,
    );
    if (more > 0) lines.push(`…and ${more} more`);
    // One line: a template value cannot hold line breaks.
    const itemsList = lines.join('  ').replace(/ {2,}•/g, ' •');

    // Template: body {{1}}=userName, {{2}}=companyName, {{3}}=itemsList
    return {
      kind: 'template',
      name: 'low_stock_alert',
      text: lowStockText({ name: userName, company: companyName, items: lines.slice(0, shown.length), more: Math.max(more, 0) }, `${businessDate(new Date())}:${user.id}`),
      components: [
        {
          type: 'body',
          parameters: [p(userName), p(companyName), p(itemsList)],
        },
      ],
    };
  }

  private async buildOverduePayment(
    _job: OverduePaymentJob,
    user: Parameters<ReportsService['customerAging']>[0],
    userName: string,
    companyName: string,
  ): Promise<NotificationPayload | null> {
    // The message is made of the report's cards (customers, total, oldest age), so one customer row is enough.
    const result = await this.allowed(() => this.reports.customerAging(user, { show_overdue_only: true, sort_by: 'overdueAmount', limit: 1 }));
    if (!result || result.summary.overdueCustomers === 0) return null;

    const overdueCount = num(result.summary.overdueCustomers);
    const totalAmount = amount(result.summary.totalOverdue);
    const oldestDays = num(result.summary.oldestOverdueDays);

    // Template: header={{1}}=userName; body {{1}}=userName, {{2}}=count, {{3}}=company, {{4}}=amount, {{5}}=days
    return {
      kind: 'template',
      name: 'overdue_payment_reminder',
      text: overdueText(
        { name: userName, company: companyName, customers: result.summary.overdueCustomers, total: totalAmount, oldestDays: Number(oldestDays) },
        `${businessDate(new Date())}:${user.id}`,
      ),
      components: [
        {
          type: 'header',
          parameters: [headerParam(userName)],
        },
        {
          type: 'body',
          parameters: [
            p(userName),
            p(overdueCount),
            p(companyName),
            p(totalAmount),
            p(oldestDays),
          ],
        },
      ],
    };
  }

  /**
   * Reads a report for the person. A report their plan or shops do not allow answers with an HTTP error: that
   * means no message, not a failure. Anything else (a database error, say) is thrown to the loop in `handle`,
   * which logs it for that person and goes on, instead of being swallowed as "nothing to send".
   */
  private async allowed<T>(read: () => Promise<T>): Promise<T | null> {
    try {
      return await read();
    } catch (err) {
      if (err instanceof HttpException) return null;
      throw err;
    }
  }

  private async resolveUserName(userId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    return user?.name ?? 'there';
  }

  private async resolveCompanyName(companyId: string | null): Promise<string> {
    if (!companyId) return 'your company';
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true } });
    return company?.companyName ?? 'your company';
  }

  private async activeLinks(companyId: string): Promise<UserChannelLink[]> {
    return this.prisma.userChannelLink.findMany({
      where: {
        companyId,
        channel: ChatChannel.WHATSAPP,
        status: ChannelLinkStatus.ACTIVE,
      },
    });
  }

  private summaryTemplates(): string[] {
    const listed = (process.env.WHATSAPP_SUMMARY_TEMPLATES ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter((name) => /^[a-z0-9_]{1,512}$/.test(name));
    return listed.length ? listed : ['daily_business_summary'];
  }

  private async wroteRecently(linkId: string): Promise<boolean> {
    const last = await this.prisma.message.findFirst({
      where: {
        direction: MessageDirection.IN,
        conversation: { userChannelLinkId: linkId },
        createdAt: { gte: new Date(Date.now() - FREE_TEXT_WINDOW_MS) },
        // A message typed on the website (stored with a "web:" id) does not open Meta's window: only a WhatsApp one does.
        OR: [{ waMessageId: null }, { NOT: { waMessageId: { startsWith: 'web:' } } }],
      },
      select: { id: true },
    });
    return Boolean(last);
  }

  private async sendToLink(link: UserChannelLink, payload: NotificationPayload, scheduled: NotificationJob['type']): Promise<void> {
    // Our own words while Meta allows them; the approved template otherwise.
    const freeText = payload.kind === 'template' && (await this.wroteRecently(link.id)) ? payload.text : null;
    const body = payload.kind === 'text' ? payload.body : (freeText ?? `[${payload.name}]`);
    const conversation = await this.getOrCreateConversation(link);
    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: MessageDirection.OUT,
        body,
        // Lets the web chat label it as a scheduled message.
        payload: { scheduled },
        status: ChatMessageStatus.QUEUED,
      },
    });

    let result: { providerMessageId: string | null };
    try {
      if (payload.kind === 'template' && freeText === null) {
        result = await this.adapter.sendTemplate({
          to: link.phoneNumber,
          name: payload.name,
          languageCode: 'en',
          components: payload.components,
        });
      } else {
        result = await this.adapter.sendText({ to: link.phoneNumber, body });
      }
    } catch (err) {
      // Not left as QUEUED: nothing will send it later.
      await this.prisma.message.update({
        where: { id: message.id },
        data: { status: ChatMessageStatus.FAILED, error: (err as Error).message.slice(0, 500) },
      });
      throw err;
    }

    await this.prisma.message.update({
      where: { id: message.id },
      data: {
        status: ChatMessageStatus.SENT,
        waMessageId: result.providerMessageId,
        error: null,
      },
    });
  }

  private async getOrCreateConversation(link: UserChannelLink): Promise<Conversation> {
    const existing = await this.prisma.conversation.findFirst({
      where: { userChannelLinkId: link.id, status: ConversationStatus.ACTIVE },
      orderBy: { createdAt: 'desc' },
    });
    if (existing) return existing;
    return this.prisma.conversation.create({
      data: { companyId: link.companyId, userChannelLinkId: link.id },
    });
  }
}
