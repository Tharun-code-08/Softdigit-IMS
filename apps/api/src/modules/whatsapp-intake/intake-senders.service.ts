import { Injectable } from '@nestjs/common';
import { ChannelLinkStatus, ChatChannel, WhatsAppIntakeSenderKind } from '@prisma/client';
import { isCompanySuspended } from '../../common/auth/company-suspension';
import { resolveRequestUser } from '../../common/auth/membership-resolver';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { PLATFORM_CHANNEL } from './intake.constants';
import { phoneKey } from '../../common/matching/name-matching';

export type IntakeSender = {
  companyId: string;
  kind: WhatsAppIntakeSenderKind;
  userId: string | null;
  customerId: string | null;
};

/**
 * Who a WhatsApp number is. Staff: a number linked to their account (Settings › WhatsApp) or mapped in the WhatsApp
 * Inbox settings. Customers: mapped there, or (when the workspace lets customers send) a customer with that WhatsApp
 * number on record. Anyone else is unknown and their messages are never processed.
 */
@Injectable()
export class IntakeSendersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Finds the sender. `companyId` is known for a workspace's own number; on the platform number the sender's own
   * link or mapping says which workspace they belong to (and a number mapped in two workspaces is not guessed).
   * A closed workspace takes nothing in: nobody is its sender, so no file is kept and nothing is read.
   */
  async identify(channelKey: string, phone: string, companyId: string | null): Promise<IntakeSender | null> {
    const sender = await this.lookUp(channelKey, phone, companyId);
    return sender && !(await isCompanySuspended(this.prisma, sender.companyId)) ? sender : null;
  }

  private lookUp(channelKey: string, phone: string, companyId: string | null): Promise<IntakeSender | null> {
    return TenantContext.runWithSystemAccess(async () => {
      const link = await this.prisma.userChannelLink.findUnique({
        where: { channel_phoneNumber: { channel: ChatChannel.WHATSAPP, phoneNumber: phone } },
        select: { userId: true, companyId: true, status: true },
      });
      const activeLink = link?.status === ChannelLinkStatus.ACTIVE ? link : null;

      if (channelKey === PLATFORM_CHANNEL) {
        if (activeLink) return { companyId: activeLink.companyId, kind: WhatsAppIntakeSenderKind.STAFF, userId: activeLink.userId, customerId: null };
        const mapped = await this.prisma.whatsAppIntakeSender.findMany({ where: { phoneNumber: phone, isActive: true }, take: 2 });
        if (mapped.length !== 1) return null;
        return { companyId: mapped[0].companyId, kind: mapped[0].kind, userId: mapped[0].userId, customerId: mapped[0].customerId };
      }

      if (!companyId) return null;
      const mapped = await this.prisma.whatsAppIntakeSender.findUnique({ where: { companyId_phoneNumber: { companyId, phoneNumber: phone } } });
      if (mapped) return mapped.isActive ? { companyId, kind: mapped.kind, userId: mapped.userId, customerId: mapped.customerId } : null;
      if (activeLink && activeLink.companyId === companyId) {
        return { companyId, kind: WhatsAppIntakeSenderKind.STAFF, userId: activeLink.userId, customerId: null };
      }
      const settings = await this.prisma.whatsAppIntakeSettings.findUnique({ where: { companyId }, select: { allowCustomers: true } });
      if (!settings?.allowCustomers) return null;
      const customerId = await this.customerWithNumber(companyId, phone);
      return customerId ? { companyId, kind: WhatsAppIntakeSenderKind.CUSTOMER, userId: null, customerId } : null;
    });
  }

  /** The one customer of this workspace with this WhatsApp number (a number on two customers is not guessed). */
  private async customerWithNumber(companyId: string, phone: string): Promise<string | null> {
    const channels = await this.prisma.customerContactChannel.findMany({
      where: { companyId, channel: 'WHATSAPP', address: phone },
      select: { customerId: true },
      take: 2,
    });
    if (channels.length === 1) return channels[0].customerId;
    if (channels.length > 1) return null;
    const key = phoneKey(phone);
    if (key.length !== 10) return null;
    const customers = await this.prisma.customer.findMany({
      where: { shop: { companyId }, isActive: true, phone: { contains: key.slice(-6) } },
      select: { id: true, phone: true },
      take: 20,
    });
    const hits = customers.filter((c) => phoneKey(c.phone) === key);
    return hits.length === 1 ? hits[0].id : null;
  }

  /** The staff member's signed-in identity in this workspace, as a request would have it; null if they can no longer act. */
  async requestUser(userId: string, companyId: string): Promise<RequestUser | null> {
    if (await isCompanySuspended(this.prisma, companyId)) return null;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { role: true } });
    if (!user || !user.isActive || user.deletedAt) return null;
    return resolveRequestUser(this.prisma, user, companyId);
  }
}
