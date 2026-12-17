import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma, UserChannelLink } from '@prisma/client';
import { ModuleAccessService } from '@/common/config/module-access.service';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import { ToolRegistry } from '../ai/tools/tool-registry';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { FLOW_LIMITS, optionTitle } from './flow-json-limits';
import { FlowSessionService } from './flow-session.service';
import { flowsOpenTo } from './flow-access';
import type { SalesOrderOffer, SalesOrderPrefill } from './sales-order-answer';
import { OTHER_CUSTOMER, SALES_ITEMS_MAX_CHARS, SALES_ORDER_FLOW, SALES_ORDER_SCREEN, type SalesOrderData } from './sales-order.flow';

const CTA = 'New sales order';
const INTRO = 'I’ll open a short form for the order: pick the customer, then list the items. I’ll show what is in stock, and you review it here before it is created.';

/** The company's records the form offers, for this person. */
export type SalesOrderLists = {
  customers: Array<{ id: string; name: string; shopId: string; shopName: string }>;
  /** The warehouse a customer typed under "Other" is added to: the person's own, or their only one. Null when it would be a guess. */
  newCustomerShopId: string | null;
  /** More than one warehouse: the list says which one each customer is in. */
  manyShops: boolean;
};

/**
 * Opens the "New sales order" form: the customers of the shops this person may act in (at most 199, with a way to type one that is not
 * listed). A customer belongs to one warehouse and the order is raised there, so the form has no warehouse field. The session remembers
 * the ids it offered. The form never creates an order: its answer becomes the same sales order draft a typed list makes, with the
 * same review (and the stock note) and approval.
 */
@Injectable()
export class SalesOrderFormService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: FlowSessionService,
    private readonly modules: ModuleAccessService,
    private readonly registry: ToolRegistry,
    private readonly config: ConfigService,
  ) {}

  /** The form is sent only when its Flow has been published and its id is set (WHATSAPP_FLOW_SALES_ORDER_ID). */
  isAvailable(companyId: string): boolean {
    return Boolean(this.flowId()) && flowsOpenTo(this.config, companyId);
  }

  private flowId(): string {
    return this.config.get<string>('WHATSAPP_FLOW_SALES_ORDER_ID')?.trim() ?? '';
  }

  private mode(): 'draft' | 'published' {
    return this.config.get<string>('WHATSAPP_FLOWS_MODE')?.trim().toLowerCase() === 'draft' ? 'draft' : 'published';
  }

  /** The person may create sales orders, and the module is on: checked before anything is read, and again when the form is answered. */
  async mayCreate(user: RequestUser): Promise<boolean> {
    if (ToolRegistry.missingPermission(user, this.registry.get('create_sales_order'))) return false;
    return Boolean(user.companyId) && (await this.modules.isEnabled(user.companyId!, user.shopId ?? null, 'sales'));
  }

  /** The form as a reply, or null when it cannot be offered (not set up, not allowed, module off, no customer to pick and nowhere to add one): the caller carries on in chat. */
  async open(link: UserChannelLink, user: RequestUser, conversationId: string, prefill: SalesOrderPrefill = {}): Promise<OutboundReply | null> {
    if (!this.isAvailable(link.companyId) || !(await this.mayCreate(user))) return null;
    const lists = await this.loadLists(user);
    if (lists.customers.length === 0 && !lists.newCustomerShopId) return null;
    const { data, offer } = this.buildForm(lists, prefill);
    const { token } = await this.sessions.open({ link, conversationId, flowKey: SALES_ORDER_FLOW, context: offer as unknown as Prisma.InputJsonValue });
    return { body: INTRO, flow: { flowKey: SALES_ORDER_FLOW, flowId: this.flowId(), token, cta: CTA, screen: SALES_ORDER_SCREEN, data: data as unknown as Record<string, unknown>, mode: this.mode() } };
  }

  /** Reads the lists as this person: the active customers of the shops they may act in. */
  async loadLists(user: RequestUser): Promise<SalesOrderLists> {
    const shopIds = accessibleShopIds(user);
    if (shopIds.length === 0) return { customers: [], newCustomerShopId: null, manyShops: false };
    const [customers, shops] = await Promise.all([
      // One place is kept for "Other": the dropdown holds 200.
      this.prisma.customer.findMany({ where: { shopId: { in: shopIds }, isActive: true, shop: { companyId: user.companyId!, isActive: true } }, select: { id: true, customerName: true, shopId: true, shop: { select: { shopName: true } } }, orderBy: { customerName: 'asc' }, take: FLOW_LIMITS.options - 1 }),
      this.prisma.shop.findMany({ where: { id: { in: shopIds }, isActive: true }, select: { id: true }, take: 2 }),
    ]);
    const own = user.shopId && shopIds.includes(user.shopId) && shops.some((s) => s.id === user.shopId) ? user.shopId : null;
    const newCustomerShopId = own ?? (shops.length === 1 ? shops[0]!.id : null);
    return { customers: customers.map((c) => ({ id: c.id, name: c.customerName, shopId: c.shopId, shopName: c.shop.shopName })), newCustomerShopId, manyShops: shopIds.length > 1 };
  }

  /** The screen's data and what was offered. A starting value that was not offered is dropped, never trusted. */
  buildForm(lists: SalesOrderLists, prefill: SalesOrderPrefill): { data: SalesOrderData; offer: SalesOrderOffer } {
    const customers = lists.customers.slice(0, FLOW_LIMITS.options - 1);
    const canAdd = Boolean(lists.newCustomerShopId);
    const listed = customers.find((c) => c.id === prefill.customerId);
    // A customer named but not in the list starts as "Other", with the name filled in (only when a new one can be added).
    const initCustomer = listed ? listed.id : prefill.customerName && canAdd ? OTHER_CUSTOMER.id : '';
    const title = (c: SalesOrderLists['customers'][number]) => optionTitle(lists.manyShops ? `${c.name} · ${c.shopName}` : c.name);
    const data: SalesOrderData = {
      customers: [...customers.map((c) => ({ id: c.id, title: title(c) })), ...(canAdd ? [OTHER_CUSTOMER] : [])],
      init_customer: initCustomer,
      init_customer_name: initCustomer === OTHER_CUSTOMER.id ? (prefill.customerName ?? '').slice(0, 120) : '',
      init_items: (prefill.items ?? '').slice(0, SALES_ITEMS_MAX_CHARS),
      init_remarks: (prefill.remarks ?? '').slice(0, 120),
    };
    return { data, offer: { customers: customers.map((c) => c.id), newCustomerShopId: lists.newCustomerShopId } };
  }
}
