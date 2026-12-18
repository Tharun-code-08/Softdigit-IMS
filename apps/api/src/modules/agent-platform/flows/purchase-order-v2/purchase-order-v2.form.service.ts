import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma, UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import type { OutboundReply } from '../../channels/channel-adapter.interface';
import { flowsOpenTo } from '../flow-access';
import { FlowSessionService } from '../flow-session.service';
import { PurchaseOrderFormService } from '../purchase-order-form.service';
import { ORDER_SCREEN, PURCHASE_ORDER_V2_FLOW } from './purchase-order-v2.flow';

const CTA = 'New purchase order';
const INTRO = 'I’ll open a short form for the order: the supplier and warehouse, then the items one at a time. You review the order here before it is created.';

/**
 * Opens the live three-screen purchase order form. It is offered only when it has been switched on for the person's company:
 * its Flow must be at Meta (WHATSAPP_FLOW_PURCHASE_ORDER_V2_ID), the endpoint must have its key, and the company must be named in
 * WHATSAPP_FLOW_PURCHASE_ORDER_V2_COMPANY_IDS (a comma-separated list; empty means nobody, so setting the Flow's id alone never
 * changes anyone's menu). Otherwise the single-screen form is offered, as before.
 */
@Injectable()
export class PurchaseOrderV2FormService {
  constructor(
    private readonly sessions: FlowSessionService,
    private readonly form: PurchaseOrderFormService,
    private readonly config: ConfigService,
  ) {}

  private flowId(): string {
    return this.config.get<string>('WHATSAPP_FLOW_PURCHASE_ORDER_V2_ID')?.trim() ?? '';
  }

  /** This form's own switch (not WHATSAPP_FLOWS_MODE, which applies to every form): `draft` opens its unpublished version, to try it on a phone. */
  private mode(): 'draft' | 'published' {
    return this.config.get<string>('WHATSAPP_FLOW_PURCHASE_ORDER_V2_MODE')?.trim().toLowerCase() === 'draft' ? 'draft' : 'published';
  }

  /** Whether this company is offered the live form. */
  isAvailable(companyId: string): boolean {
    const named = (this.config.get<string>('WHATSAPP_FLOW_PURCHASE_ORDER_V2_COMPANY_IDS') ?? '').split(',').map((id) => id.trim()).filter(Boolean);
    const endpointReady = Boolean(this.config.get<string>('WHATSAPP_FLOW_PRIVATE_KEY')?.trim());
    return Boolean(this.flowId()) && endpointReady && named.includes(companyId) && flowsOpenTo(this.config, companyId);
  }

  /** The form as a reply, or null when it is not on for this person's company or they may not make purchase orders: the caller offers the single-screen form. */
  async open(link: UserChannelLink, user: RequestUser, conversationId: string): Promise<OutboundReply | null> {
    if (!this.isAvailable(link.companyId) || !(await this.form.mayCreate(user))) return null;
    const lists = await this.form.loadLists(user);
    if (lists.warehouses.length === 0) return null;
    // The session starts empty: the endpoint fills in what it offers when the form opens.
    const { token } = await this.sessions.open({ link, conversationId, flowKey: PURCHASE_ORDER_V2_FLOW, context: { offered: { suppliers: [], warehouses: [], products: [] }, lines: [] } as unknown as Prisma.InputJsonValue });
    // A live form's first screen comes from the endpoint when it opens, so no screen or data is sent with the message.
    return { body: INTRO, flow: { flowKey: PURCHASE_ORDER_V2_FLOW, flowId: this.flowId(), token, cta: CTA, screen: ORDER_SCREEN, data: {}, live: true, mode: this.mode() } };
  }
}
