import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentStatus, type UserChannelLink } from '@prisma/client';
import { ModuleAccessService } from '@/common/config/module-access.service';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import { ToolRegistry } from '../../ai/tools/tool-registry';
import type { OutboundReply } from '../../channels/channel-adapter.interface';
import { FlowSessionService } from '../flow-session.service';
import { LiveFormGate } from '../live-form';
import { RECEIPT_SCREEN, SUPPLIER_RETURN_V2_FLOW } from './supplier-return-v2.flow';
import type { ReturnFlowContext } from './supplier-return-v2.state';

/** How many of the latest posted receipts the form offers (a dropdown holds 200). */
const RECEIPT_OPTIONS = 100;

/**
 * Opens the live supplier return form (WHATSAPP_FLOW_SUPPLIER_RETURN_V2_ID, _COMPANY_IDS and _MODE; see LiveFormGate). Until it is
 * switched on for the person's company, "Return to supplier" opens the single-screen form, as before.
 */
@Injectable()
export class SupplierReturnV2FormService extends LiveFormGate {
  protected readonly setting = 'WHATSAPP_FLOW_SUPPLIER_RETURN_V2';
  protected readonly flowKey = SUPPLIER_RETURN_V2_FLOW;
  protected readonly firstScreen = RECEIPT_SCREEN;
  protected readonly cta = 'Return to supplier';
  protected readonly intro = 'I’ll open a short form for the return: the goods receipt the goods came in on and why they go back, then the items one at a time. You review it here before it is created.';

  constructor(
    sessions: FlowSessionService,
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly registry: ToolRegistry,
    private readonly modules: ModuleAccessService,
  ) {
    super(sessions, config);
  }

  /** The person may make purchase documents and hold stock rights, and the module is on: checked before anything is read, and on every screen. */
  async mayCreate(user: RequestUser): Promise<boolean> {
    if (ToolRegistry.missingPermission(user, this.registry.get('draft_purchase_document_from_message'))) return false;
    if (!user.permissions.includes('shop:write')) return false;
    return Boolean(user.companyId) && (await this.modules.isEnabled(user.companyId!, user.shopId ?? null, 'returns'));
  }

  /** The latest posted goods receipts of the stores this person may act in, newest first. */
  async loadReceipts(user: RequestUser): Promise<Array<{ id: string; number: string; supplier: string; shopId: string }>> {
    const shopIds = accessibleShopIds(user);
    if (shopIds.length === 0 || !user.companyId) return [];
    const rows = await this.prisma.goodsReceiptHeader.findMany({
      where: { status: DocumentStatus.POSTED, shopId: { in: shopIds }, shop: { companyId: user.companyId } },
      select: { id: true, grNumber: true, supplierName: true, shopId: true },
      orderBy: [{ grDate: 'desc' }, { createdAt: 'desc' }],
      take: RECEIPT_OPTIONS,
    });
    return rows.map((r) => ({ id: r.id, number: r.grNumber, supplier: r.supplierName, shopId: r.shopId }));
  }

  /** The form as a reply, or null when it is not on for this person's company, they may not make returns, or there is no posted receipt: the caller offers the single-screen form. */
  async open(link: UserChannelLink, user: RequestUser, conversationId: string): Promise<OutboundReply | null> {
    if (!this.isAvailable(link.companyId) || !(await this.mayCreate(user))) return null;
    if ((await this.loadReceipts(user)).length === 0) return null;
    const context: ReturnFlowContext = { offered: { receipts: [], lines: [] }, lines: [] };
    return this.reply(link, conversationId, context);
  }
}
