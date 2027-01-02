import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { accessibleShopIds, assertShopScope, isShopScopedRole, requireCompanyId, shopListWhere } from '../../common/utils/shop-scope';
import { UpdateNotificationConfigDto } from './dto/update-notification-config.dto';
import { getIdempotentResult, setIdempotentResult } from '../../common/utils/idempotency';
import { AlertChecksService } from './alert-checks.service';

const CONFIG_KEY_PREFIX = 'notifications_matrix_config_v1';

const defaultNotificationConfig = {
  version: '1.0',
  groups: [
    {
      id: 'procurement',
      title: 'Procurement',
      moduleTags: ['RFQs', 'Quotations', 'Contracts', 'Purchase Orders'],
      rules: [
        {
          id: 'rfq_submitted',
          title: 'New RFQ submitted and awaiting supplier responses',
          notifyTo: 'Purchase Manager',
          severity: 'ACTION',
          channels: ['Email', 'In-app'],
        },
        {
          id: 'rfq_deadline',
          title: 'RFQ response deadline approaching (24 hrs)',
          notifyTo: 'Procurement Team',
          severity: 'WARNING',
          channels: ['Email', 'In-app'],
        },
        {
          id: 'po_pending_approval',
          title: 'New PO pending approval (above threshold)',
          notifyTo: 'Finance Head, Management',
          severity: 'ACTION',
          channels: ['Email', 'In-app'],
        },
      ],
    },
    {
      id: 'inventory_warehouse',
      title: 'Inventory & Warehouse',
      moduleTags: ['Products', 'Goods Receipt', 'Goods Issue', 'Warehouse'],
      rules: [
        {
          id: 'low_stock',
          title: 'Low stock threshold breached',
          notifyTo: 'Store Keeper, Inventory Manager',
          severity: 'URGENT',
          channels: ['In-app', 'Email', 'WhatsApp'],
        },
      ],
    },
    {
      id: 'finance',
      title: 'Finance',
      moduleTags: ['Invoices', 'Payments'],
      rules: [
        {
          id: 'invoice_overdue',
          title: 'Invoice overdue for collection',
          notifyTo: 'Accounts Team',
          severity: 'WARNING',
          channels: ['Email'],
        },
      ],
    },
  ],
};

@Injectable()
export class AlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly checks: AlertChecksService,
  ) {}

  /**
   * system_settings has no tenant isolation, so the key carries the tenant: the user's
   * shop, or their company when they have no home shop (never one row shared by everyone).
   */
  private configKey(user: Pick<RequestUser, 'shopId' | 'companyId'>) {
    if (user.shopId) return `${CONFIG_KEY_PREFIX}:${user.shopId}`;
    if (!user.companyId) throw new ForbiddenException('Company context is required');
    return `${CONFIG_KEY_PREFIX}:company-${user.companyId}`;
  }

  /** The newest hundred: of one shop, or of every shop that the person may see. */
  async list(user: RequestUser, shopId?: string) {
    if (shopId) assertShopScope(user, shopId);
    return this.prisma.alertEvent.findMany({
      where: {
        // Include shop-scoped alerts the user can see, plus global (shopId=null) alerts.
        OR: [{ shop: shopListWhere(user), ...(shopId ? { shopId } : {}) }, { shopId: null }],
      },
      orderBy: { triggeredAt: 'desc' },
      take: 100,
    });
  }

  async markRead(user: RequestUser, id: string) {
    // Use updateMany so we can add a scope filter without a separate read.
    // If the alert is outside the user's scope, count===0 and we silently ignore it.
    await this.prisma.alertEvent.updateMany({
      where: {
        id,
        OR: [{ shop: shopListWhere(user) }, { shopId: null }],
      },
      // Reading an alert is not resolving it: the condition may still hold,
      // and treating it as resolved made the next run raise it again.
      data: { isRead: true },
    });
  }

  async getNotificationConfig(user: RequestUser) {
    const key = this.configKey(user);
    const setting = await this.prisma.systemSetting.findUnique({ where: { key } });
    if (!setting) {
      return defaultNotificationConfig;
    }
    return setting.value;
  }

  async updateNotificationConfig(user: RequestUser, dto: UpdateNotificationConfigDto) {
    const key = this.configKey(user);
    const value = {
      version: dto.version ?? '1.0',
      groups: dto.groups.map((group) => ({
        id: group.id,
        title: group.title,
        moduleTags: [...group.moduleTags],
        rules: group.rules.map((rule) => ({
          id: rule.id,
          title: rule.title,
          notifyTo: rule.notifyTo,
          severity: rule.severity,
          channels: [...rule.channels],
        })),
      })),
      updatedAt: new Date().toISOString(),
      updatedBy: user.id,
    } as Prisma.InputJsonValue;
    const saved = await this.prisma.systemSetting.upsert({
      where: { key },
      update: { value, updatedById: user.id },
      create: { key, value, createdById: user.id, updatedById: user.id },
    });
    return saved.value;
  }

  /** Runs the alert checks for the caller's company only, by the same rules as the daily job. */
  async runAutomationChecks(user: RequestUser) {
    const companyId = requireCompanyId(user);
    // B6.1a-3: a shop-scoped person runs the checks for the shops they may act in, keyed apart from a full run.
    const scoped = isShopScopedRole(user.role);
    const shops = await this.prisma.shop.findMany({ where: { companyId, ...(scoped ? { id: { in: accessibleShopIds(user) } } : {}) }, select: { id: true } });
    const shopIds = shops.map((shop) => shop.id);
    if (shopIds.length === 0) return { generated: 0 };
    const scopeKey = scoped ? [...shopIds].sort().join(',') : 'all';
    const idempotencyKey = `alerts:automation:${companyId}:${scopeKey}:${new Date().toISOString().slice(0, 13)}`;
    const already = await this.prisma.$transaction((tx) =>
      getIdempotentResult<{ generated: number }>(tx, idempotencyKey),
    );
    if (already) return already;

    const result = await this.checks.checkCompany(companyId, shopIds, { isAsked: true });
    await this.prisma.$transaction((tx) => setIdempotentResult(tx, idempotencyKey, result));
    return result;
  }

  /** Deletes old alerts of the caller's company only: those that are read and over. */
  async runRetention(user: RequestUser, daysToKeep = 90) {
    const { cutoff, deleted } = await this.checks.deleteOld(requireCompanyId(user), daysToKeep);
    return { daysToKeep, cutoff: cutoff.toISOString(), deleted };
  }
}
