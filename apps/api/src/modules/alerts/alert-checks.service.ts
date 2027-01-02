import { Injectable, Logger } from '@nestjs/common';
import { AlertType, DocumentStatus, InvoiceStatus, Prisma, PurchaseOrderStatus } from '@prisma/client';
import { ordersInState, TO_RECEIVE } from '../../common/purchasing/order-progress';
import { invoiceOpenBalance } from '../../common/utils/invoice-balance';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EFFECTIVE_CURRENT_STOCK_SQL } from '../stock/effective-current-stock';
import { ALERT_MAILS, alertMail, memoryKey, newSince, readMemory, type AlertMail, type MailLine, type MailMemory, type ToldUntil } from './alert-mail';

/** Something that is so now. Its alert stays open for as long as the same check finds it. */
type Finding = {
  alertType: AlertType;
  referenceType: string;
  referenceId: string;
  shopId: string;
  title: string;
  message: string;
  /** Its line in the email, for the kinds that are emailed. */
  line?: string;
};

const CHECKED: AlertType[] = [AlertType.LOW_STOCK, AlertType.RFQ_DEADLINE, AlertType.CONTRACT_EXPIRY, AlertType.PO_OVERDUE];
const MAILED_ALERT = { lowStock: AlertType.LOW_STOCK, rfqDeadline: AlertType.RFQ_DEADLINE } satisfies Partial<Record<AlertMail, AlertType>>;

const DAY_MS = 86_400_000;
const KEPT_DAYS = 90;
/** A confirmed order is late when it has waited longer than this for its goods. */
const LATE_AFTER_DAYS = 14;
const CONTRACT_ENDS_WITHIN_DAYS = 30;

const daysFrom = (day: Date, days: number) => new Date(day.getTime() + days * DAY_MS);
const isoDay = (day: Date) => day.toISOString().slice(0, 10);
const shownDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const keyOf = (alert: { alertType: AlertType; shopId: string | null; referenceId: string | null }) => `${alert.alertType}:${alert.shopId}:${alert.referenceId}`;

/**
 * The checks behind the list of alerts: low stock, deadlines of quote requests, contracts that end, and orders that wait for
 * their goods. The button and the daily job both come here, so that both follow the same rules (alert-mail.ts) for emails.
 */
@Injectable()
export class AlertChecksService {
  private readonly logger = new Logger(AlertChecksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly email: EmailNotificationsService,
  ) {}

  /**
   * Runs as the company. Raises what is new, closes what is over, and emails staff. `isAsked`: somebody pressed the button
   * and wants to see what is found. Otherwise the alerts of a shop that is checked for the first time come in as read, so
   * that the list does not start with hundreds of new ones.
   */
  async checkCompany(companyId: string, shopIds: readonly string[], { isAsked = false, now = new Date() }: { isAsked?: boolean; now?: Date } = {}): Promise<{ generated: number }> {
    if (!shopIds.length) return { generated: 0 };
    const today = await companyToday(this.prisma, companyId, now);
    const findings = (
      await Promise.all([this.lowStock(shopIds), this.quoteDeadlines(shopIds, today), this.endingContracts(shopIds, today), this.lateOrders(shopIds, today)])
    ).flat();
    const stamp: ToldUntil = { day: isoDay(today), at: now.toISOString() };
    const { raised, raisedAt, memory } = await this.keep(companyId, shopIds, findings, { stamp, isAsked });

    const known = raised.filter(({ shopId }) => shopId && memory.shops[shopId]);
    // A failure here leaves the alerts as they are: they stand in the list.
    await Promise.all(
      known.map((row) =>
        this.notifications
          .enqueue({ alertEventId: row.id, alertType: String(row.alertType), title: row.title, message: row.message, shopId: row.shopId, severity: row.severity })
          .catch(() => undefined),
      ),
    );
    await this.mail(companyId, shopIds, findings, { raisedAt, memory, today, stamp });
    return { generated: raised.length };
  }

  /** Deletes alerts that are read and over. An open one stays: taken away, the next check would raise and email it as new. */
  async deleteOld(companyId: string, daysToKeep = KEPT_DAYS): Promise<{ cutoff: Date; deleted: number }> {
    const cutoff = new Date(Date.now() - daysToKeep * DAY_MS);
    const { count } = await this.prisma.alertEvent.deleteMany({ where: { shop: { companyId }, isRead: true, resolvedAt: { not: null }, triggeredAt: { lt: cutoff } } });
    return { cutoff, deleted: count };
  }

  /**
   * Brings the alerts in line with what was found. One check of a company at a time, so that the button and the job do not
   * raise the same twice. `memory` is how it was before this check: a shop that is missing there is checked for the first time.
   */
  private async keep(companyId: string, shopIds: readonly string[], findings: readonly Finding[], { stamp, isAsked }: { stamp: ToldUntil; isAsked: boolean }) {
    return this.prisma.$transaction(
      async (tx) => {
        await this.lock(tx, companyId);
        const memory = await this.memoryOf(tx, companyId);
        const open = await tx.alertEvent.findMany({
          where: { alertType: { in: CHECKED }, resolvedAt: null, shopId: { in: [...shopIds] }, referenceId: { not: null } },
          select: { id: true, alertType: true, shopId: true, referenceId: true, triggeredAt: true },
        });
        const found = new Set(findings.map(keyOf));
        const over = open.filter((alert) => !found.has(keyOf(alert)));
        if (over.length) await tx.alertEvent.updateMany({ where: { id: { in: over.map(({ id }) => id) } }, data: { resolvedAt: new Date(stamp.at), isRead: true } });

        const raisedAt = new Map(open.map((alert) => [keyOf(alert), alert.triggeredAt]));
        const fresh = findings.filter((finding) => !raisedAt.has(keyOf(finding)));
        const raised = fresh.length
          ? await tx.alertEvent.createManyAndReturn({
              data: fresh.map(({ line: _line, ...finding }) => ({ ...finding, severity: 'HIGH', triggeredAt: new Date(stamp.at), isRead: !isAsked && !memory.shops[finding.shopId] })),
            })
          : [];
        for (const alert of raised) raisedAt.set(keyOf(alert), alert.triggeredAt);

        const firstTime = shopIds.filter((shopId) => !memory.shops[shopId]);
        if (firstTime.length) {
          const shops: MailMemory['shops'] = { ...memory.shops };
          for (const shopId of firstTime) shops[shopId] = Object.fromEntries(ALERT_MAILS.map((kind) => [kind, stamp]));
          await this.remember(tx, companyId, { shops });
        }
        return { raised, raisedAt, memory };
      },
      { timeout: 60_000 },
    );
  }

  /** One email at most for each kind and shop. Only for workspaces that have saved their email settings: nobody else has asked for any. */
  private async mail(
    companyId: string,
    shopIds: readonly string[],
    findings: readonly Finding[],
    { raisedAt, memory, today, stamp }: { raisedAt: ReadonlyMap<string, Date>; memory: MailMemory; today: Date; stamp: ToldUntil },
  ): Promise<void> {
    const shops = await this.prisma.shop.findMany({ where: { id: { in: [...shopIds] } }, select: { id: true, shopName: true } });
    for (const shop of shops) {
      const due = ALERT_MAILS.flatMap((kind) => {
        const since = newSince(memory, shop.id, kind, stamp.day);
        return since ? [{ kind, since }] : [];
      });
      if (!due.length || !(await this.email.hasSavedSettings(companyId, shop.id))) continue;
      for (const { kind, since } of due) {
        const lines = kind === 'invoiceOverdue' ? await this.overdueInvoices(shop.id, today, since) : this.linesOf(MAILED_ALERT[kind], shop.id, findings, raisedAt, since);
        if (!lines.some(({ isNew }) => isNew)) continue;
        try {
          const { sent } = await this.email.sendInternalAlert({
            shopId: shop.id,
            alertKey: kind,
            ...alertMail(kind, lines, shop.shopName),
            // Whoever has had the email of this day is left out, also when noting it down below has failed.
            dedupe: { templateId: `internal_alert_${kind}`, entityType: 'shop-day', entityId: `${shop.id}:${stamp.day}` },
          });
          // Nobody got it, because it is switched off or the workspace may not send now: the next check tries again.
          if (sent) await this.toldNow(companyId, shop.id, kind, stamp);
        } catch (error) {
          this.logger.warn(`The ${kind} email for shop ${shop.id} was not sent: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  }

  private linesOf(alertType: AlertType, shopId: string, findings: readonly Finding[], raisedAt: ReadonlyMap<string, Date>, since: ToldUntil): MailLine[] {
    return findings
      .filter((finding) => finding.alertType === alertType && finding.shopId === shopId)
      .map((finding) => ({ text: finding.line ?? finding.title, isNew: (raisedAt.get(keyOf(finding))?.getTime() ?? 0) > Date.parse(since.at) }));
  }

  // -- What was told so far ----------------------------------------------------

  private async lock(tx: Prisma.TransactionClient, companyId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`alert-checks:${companyId}`}, 0))`;
  }

  private async memoryOf(tx: Prisma.TransactionClient, companyId: string): Promise<MailMemory> {
    return readMemory((await tx.systemSetting.findUnique({ where: { key: memoryKey(companyId) }, select: { value: true } }))?.value);
  }

  private async remember(tx: Prisma.TransactionClient, companyId: string, memory: MailMemory): Promise<void> {
    const key = memoryKey(companyId);
    const value = memory as unknown as Prisma.InputJsonValue;
    await tx.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
  }

  private async toldNow(companyId: string, shopId: string, kind: AlertMail, stamp: ToldUntil): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, companyId);
      const { shops } = await this.memoryOf(tx, companyId);
      await this.remember(tx, companyId, { shops: { ...shops, [shopId]: { ...shops[shopId], [kind]: stamp } } });
    });
  }

  // -- The checks --------------------------------------------------------------

  private async lowStock(shopIds: readonly string[]): Promise<Finding[]> {
    const stock = Prisma.raw(`(${EFFECTIVE_CURRENT_STOCK_SQL})`);
    const rows = await this.prisma.$queryRaw<Array<{ shop_id: string; product_id: string; product_code: string; description: string; uom: string; current_stock: string; min_stock_level: string }>>(Prisma.sql`
      SELECT pp.shop_id::text AS shop_id,
             p.id::text AS product_id,
             p.product_code,
             p.description,
             p.uom,
             ${stock}::text AS current_stock,
             pp.min_stock_level::text AS min_stock_level
      FROM product_plants pp
      INNER JOIN products p ON p.id = pp.product_id
      LEFT JOIN stock_summary s
        ON s.shop_id = pp.shop_id
       AND s.product_id = pp.product_id
      WHERE pp.is_active = true
        AND p.is_active = true
        AND pp.shop_id = ANY(${[...shopIds]}::uuid[])
        AND pp.min_stock_level > 0
        AND ${stock} <= pp.min_stock_level
      ORDER BY pp.shop_id, p.description, p.product_code
    `);
    return rows.map((row) => {
      const [left, minimum] = [Number(row.current_stock), Number(row.min_stock_level)];
      return {
        alertType: AlertType.LOW_STOCK,
        referenceType: 'PRODUCT',
        referenceId: row.product_id,
        shopId: row.shop_id,
        title: `Low stock: ${row.product_code}`,
        message: `${row.description} is below minimum stock level (${left} / ${minimum}).`,
        line: `${row.description}: ${left} ${row.uom}, minimum ${minimum}`,
      };
    });
  }

  private async quoteDeadlines(shopIds: readonly string[], today: Date): Promise<Finding[]> {
    const rows = await this.prisma.rfqHeader.findMany({
      where: { shopId: { in: [...shopIds] }, status: DocumentStatus.POSTED, closedAt: null, deadline: { gte: today, lt: daysFrom(today, 2) } },
      select: { id: true, rfqNumber: true, title: true, shopId: true, deadline: true },
      orderBy: [{ deadline: 'asc' }, { rfqNumber: 'asc' }],
    });
    return rows.map((row) => ({
      alertType: AlertType.RFQ_DEADLINE,
      referenceType: 'RFQ',
      referenceId: row.id,
      shopId: row.shopId,
      title: `RFQ deadline approaching: ${row.rfqNumber}`,
      message: `RFQ "${row.title}" response deadline is within 24 hours.`,
      line: `${row.rfqNumber}, ${row.title}: answers until ${shownDay.format(row.deadline!)}`,
    }));
  }

  private async endingContracts(shopIds: readonly string[], today: Date): Promise<Finding[]> {
    const rows = await this.prisma.contractHeader.findMany({
      where: { shopId: { in: [...shopIds] }, terminatedAt: null, endDate: { gte: today, lte: daysFrom(today, CONTRACT_ENDS_WITHIN_DAYS) } },
      select: { id: true, contractNumber: true, title: true, shopId: true },
    });
    return rows.map((row) => ({
      alertType: AlertType.CONTRACT_EXPIRY,
      referenceType: 'CONTRACT',
      referenceId: row.id,
      shopId: row.shopId,
      title: `Contract expiring: ${row.contractNumber}`,
      message: `Contract ${row.title} is expiring soon.`,
    }));
  }

  /** Confirmed orders with something still to come. A draft waits for its confirmation, and a received order for nothing. */
  private async lateOrders(shopIds: readonly string[], today: Date): Promise<Finding[]> {
    const old = await this.prisma.purchaseOrderHeader.findMany({
      where: { shopId: { in: [...shopIds] }, status: PurchaseOrderStatus.CONFIRMED, poDate: { lt: daysFrom(today, -LATE_AFTER_DAYS) } },
      select: { id: true, poNumber: true, poDate: true, supplier: true, shopId: true },
    });
    if (!old.length) return [];
    const waiting = new Set(await ordersInState(this.prisma, TO_RECEIVE, shopIds));
    return old
      .filter(({ id }) => waiting.has(id))
      .map((order) => ({
        alertType: AlertType.PO_OVERDUE,
        referenceType: 'PURCHASE_ORDER',
        referenceId: order.id,
        shopId: order.shopId,
        title: `PO overdue: ${order.poNumber}`,
        message: `${order.poNumber} from ${order.supplier} has waited ${Math.round((today.getTime() - order.poDate.getTime()) / DAY_MS)} days for its goods.`,
      }));
  }

  /** They make no alert, only the email. New is what fell due since the last one, and what was entered since with a due date already past. */
  private async overdueInvoices(shopId: string, today: Date, since: ToldUntil): Promise<MailLine[]> {
    const invoices = await this.prisma.invoiceHeader.findMany({
      where: { shopId, status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID] }, dueDate: { lt: today } },
      select: { invoiceNumber: true, dueDate: true, createdAt: true, currency: true, totalValue: true, paidValue: true, creditedValue: true, customer: { select: { customerName: true } } },
      orderBy: [{ dueDate: 'desc' }, { invoiceNumber: 'asc' }],
    });
    return invoices.flatMap(({ invoiceNumber, dueDate, createdAt, currency, customer, ...values }) => {
      const open = invoiceOpenBalance(values);
      if (open.lte(0) || !dueDate) return [];
      return [
        {
          text: `${invoiceNumber}, ${customer.customerName}: ${currency} ${open.toFixed(2)} open, due ${shownDay.format(dueDate)}`,
          isNew: isoDay(dueDate) >= since.day || createdAt.getTime() > Date.parse(since.at),
        },
      ];
    });
  }
}
