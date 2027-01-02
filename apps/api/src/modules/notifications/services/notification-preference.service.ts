import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { UpdateNotificationPreferenceDto } from '../dto';
import { MembershipStatus, NotificationPreference, RoleName } from '@prisma/client';
import { TenantContext } from '../../../common/tenant/tenant-context';

@Injectable()
export class NotificationPreferenceService {
  private readonly logger = new Logger(NotificationPreferenceService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Get or create notification preferences for a user
   */
  async getOrCreatePreferences(userId: string, companyId: string): Promise<NotificationPreference> {
    let preferences = await this.prisma.notificationPreference.findUnique({
      where: { userId },
    });

    if (!preferences) {
      // Create default preferences
      preferences = await this.prisma.notificationPreference.create({
        data: {
          userId,
          companyId,
          grCreated: true,
          grApproved: true,
          grRejected: true,
          poApprovalRequired: true,
          poApproved: true,
          poRejected: true,
          lowStockAlert: true,
          transferCompleted: true,
          inventoryAdjustment: true,
          loginAlert: true,
          deviceAlert: true,
          assistantNotices: true,
          pushEnabled: true,
          emailEnabled: false,
        },
      });
    }

    return preferences;
  }

  /**
   * Get user's notification preferences
   */
  async getPreferences(userId: string): Promise<NotificationPreference> {
    const preferences = await this.prisma.notificationPreference.findUnique({
      where: { userId },
    });

    if (!preferences) {
      throw new NotFoundException('Notification preferences not found');
    }

    return preferences;
  }

  /**
   * A person has one set of settings for all their companies. Somebody else may change it only as an Owner of every
   * company this person owns, also while their login there is paused.
   */
  async assertMayChange(userId: string, callerId: string): Promise<void> {
    if (userId === callerId) return;
    const role = { name: RoleName.OWNER };
    // With system access: row security shows only the company the caller works in.
    const ownedWithoutCaller = await TenantContext.runWithSystemAccess(() =>
      this.prisma.companyMembership.count({
        where: {
          userId,
          role,
          status: { not: MembershipStatus.REMOVED },
          company: { memberships: { none: { userId: callerId, role, status: MembershipStatus.ACTIVE } } },
        },
      }),
    );
    if (ownedWithoutCaller > 0) throw new ForbiddenException('Only this person can change their notification settings');
  }

  /** Somebody's own settings, from whichever of their companies: row security shows them in one of these only. */
  getOwnPreferences(userId: string, companyId: string): Promise<NotificationPreference> {
    return TenantContext.runWithSystemAccess(() => this.getOrCreatePreferences(userId, companyId));
  }

  updateOwnPreferences(userId: string, companyId: string, dto: UpdateNotificationPreferenceDto): Promise<NotificationPreference> {
    return TenantContext.runWithSystemAccess(() => this.updatePreferences(userId, companyId, dto));
  }

  /**
   * Update user's notification preferences
   */
  async updatePreferences(userId: string, companyId: string, dto: UpdateNotificationPreferenceDto): Promise<NotificationPreference> {
    // Ensure preferences exist
    await this.getOrCreatePreferences(userId, companyId);

    const preferences = await this.prisma.notificationPreference.update({
      where: { userId },
      data: {
        grCreated: dto.grCreated !== undefined ? dto.grCreated : undefined,
        grApproved: dto.grApproved !== undefined ? dto.grApproved : undefined,
        grRejected: dto.grRejected !== undefined ? dto.grRejected : undefined,
        poApprovalRequired: dto.poApprovalRequired !== undefined ? dto.poApprovalRequired : undefined,
        poApproved: dto.poApproved !== undefined ? dto.poApproved : undefined,
        poRejected: dto.poRejected !== undefined ? dto.poRejected : undefined,
        lowStockAlert: dto.lowStockAlert !== undefined ? dto.lowStockAlert : undefined,
        transferCompleted: dto.transferCompleted !== undefined ? dto.transferCompleted : undefined,
        inventoryAdjustment: dto.inventoryAdjustment !== undefined ? dto.inventoryAdjustment : undefined,
        loginAlert: dto.loginAlert !== undefined ? dto.loginAlert : undefined,
        deviceAlert: dto.deviceAlert !== undefined ? dto.deviceAlert : undefined,
        assistantNotices: dto.assistantNotices !== undefined ? dto.assistantNotices : undefined,
        pushEnabled: dto.pushEnabled !== undefined ? dto.pushEnabled : undefined,
        emailEnabled: dto.emailEnabled !== undefined ? dto.emailEnabled : undefined,
      },
    });

    return preferences;
  }

  /**
   * Check if a user wants to receive a specific notification type
   */
  async shouldReceiveNotification(userId: string, companyId: string, notificationType: string): Promise<boolean> {
    const prefs = await this.getOrCreatePreferences(userId, companyId);

    const typeMap: Record<string, keyof NotificationPreference> = {
      GOODS_RECEIPT_CREATED: 'grCreated',
      GOODS_RECEIPT_APPROVED: 'grApproved',
      GOODS_RECEIPT_REJECTED: 'grRejected',
      PURCHASE_ORDER_APPROVED: 'poApprovalRequired',
      PURCHASE_ORDER_APPROVED_AP: 'poApproved',
      PURCHASE_ORDER_REJECTED: 'poRejected',
      LOW_STOCK: 'lowStockAlert',
      CRITICAL_STOCK: 'lowStockAlert',
      WAREHOUSE_TRANSFER_COMPLETED: 'transferCompleted',
      INVENTORY_ADJUSTMENT_COMPLETED: 'inventoryAdjustment',
      NEW_DEVICE_LOGIN: 'deviceAlert',
      LOGIN_ATTEMPT_LOCKOUT: 'loginAlert',
      ASSISTANT_PAPER_READ: 'assistantNotices',
      ASSISTANT_DRAFT_WAITING: 'assistantNotices',
    };

    const prefKey = typeMap[notificationType];
    if (!prefKey) {
      return true; // Default to sending if type not in map
    }

    const pref = prefs[prefKey];
    return pref === true || pref === null; // Allow if not explicitly disabled
  }

  /**
   * Bulk enable/disable notifications
   */
  async bulkToggle(userId: string, companyId: string, enable: boolean): Promise<NotificationPreference> {
    return this.updatePreferences(userId, companyId, {
      grCreated: enable,
      grApproved: enable,
      grRejected: enable,
      poApprovalRequired: enable,
      poApproved: enable,
      poRejected: enable,
      lowStockAlert: enable,
      transferCompleted: enable,
      inventoryAdjustment: enable,
      loginAlert: enable,
      deviceAlert: enable,
      assistantNotices: enable,
      pushEnabled: enable,
    });
  }

  /**
   * Reset preferences to defaults
   */
  async resetToDefaults(userId: string, companyId: string): Promise<NotificationPreference> {
    return this.updatePreferences(userId, companyId, {
      grCreated: true,
      grApproved: true,
      grRejected: true,
      poApprovalRequired: true,
      poApproved: true,
      poRejected: true,
      lowStockAlert: true,
      transferCompleted: true,
      inventoryAdjustment: true,
      loginAlert: true,
      deviceAlert: true,
      assistantNotices: true,
      pushEnabled: true,
      emailEnabled: false,
    });
  }
}
