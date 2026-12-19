import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { UserChannelLink } from '@prisma/client';
import { ModuleAccessService } from '@/common/config/module-access.service';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import { ToolRegistry } from '../../ai/tools/tool-registry';
import type { OutboundReply } from '../../channels/channel-adapter.interface';
import { FLOW_LIMITS } from '../flow-json-limits';
import { FlowSessionService } from '../flow-session.service';
import { LiveFormGate } from '../live-form';
import { GOODS_ISSUE_V2_FLOW, ISSUE_SCREEN } from './goods-issue-v2.flow';
import type { GiFlowContext } from './goods-issue-v2.state';

/**
 * Opens the live goods issue form (WHATSAPP_FLOW_GOODS_ISSUE_V2_ID, _COMPANY_IDS and _MODE; see LiveFormGate). Until it is
 * switched on for the person's company the menu's "Issue stock" row carries on in the chat, as the assistant always did.
 */
@Injectable()
export class GoodsIssueV2FormService extends LiveFormGate {
  protected readonly setting = 'WHATSAPP_FLOW_GOODS_ISSUE_V2';
  protected readonly flowKey = GOODS_ISSUE_V2_FLOW;
  protected readonly firstScreen = ISSUE_SCREEN;
  protected readonly cta = 'New goods issue';
  protected readonly intro = 'I’ll open a short form for the issue: the store and the reason, then the items one at a time. You review it here, and the stock only goes down when you approve.';

  constructor(
    sessions: FlowSessionService,
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly registry: ToolRegistry,
    private readonly modules: ModuleAccessService,
  ) {
    super(sessions, config);
  }

  /** The person may issue stock, and the module is on: checked before anything is read, and again on every screen and when the form is answered. */
  async mayCreate(user: RequestUser): Promise<boolean> {
    if (ToolRegistry.missingPermission(user, this.registry.get('create_goods_issue'))) return false;
    return Boolean(user.companyId) && (await this.modules.isEnabled(user.companyId!, user.shopId ?? null, 'goods-issues'));
  }

  /** The stores this person may act in. */
  async loadWarehouses(user: RequestUser): Promise<Array<{ id: string; name: string }>> {
    const shopIds = accessibleShopIds(user);
    if (shopIds.length === 0) return [];
    const shops = await this.prisma.shop.findMany({ where: { id: { in: shopIds }, isActive: true }, select: { id: true, shopName: true }, orderBy: { shopName: 'asc' }, take: FLOW_LIMITS.options });
    return shops.map((s) => ({ id: s.id, name: s.shopName }));
  }

  /** The form as a reply, or null when it is not on for this person's company, they may not issue stock, or they have no store: the caller carries on in chat. */
  async open(link: UserChannelLink, user: RequestUser, conversationId: string): Promise<OutboundReply | null> {
    if (!this.isAvailable(link.companyId) || !(await this.mayCreate(user))) return null;
    if ((await this.loadWarehouses(user)).length === 0) return null;
    const context: GiFlowContext = { offered: { warehouses: [], products: [] }, lines: [] };
    return this.reply(link, conversationId, context);
  }
}
