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
import type { PurchaseOrderOffer, PurchaseOrderPrefill } from './purchase-order-answer';
import { ITEMS_MAX_CHARS, OTHER_SUPPLIER, PURCHASE_ORDER_FLOW, PURCHASE_ORDER_SCREEN, type PurchaseOrderData } from './purchase-order.flow';

const CTA = 'New purchase order';
const INTRO = 'I’ll open a short form for the order: pick the supplier and warehouse, then list the items. You review it here before it is created.';

/** The company's records the form offers, for this person. */
export type PurchaseOrderLists = {
  suppliers: Array<{ id: string; name: string }>;
  warehouses: Array<{ id: string; name: string }>;
};

/**
 * Opens the "New purchase order" form: the company's suppliers (at most 199, with a way to type one that is not listed) and the
 * warehouses this person may act in, with the person's own warehouse chosen. The session remembers the ids it offered. The form never
 * creates an order: its answer becomes the same purchase order draft a typed list makes, with the same review and approval.
 */
@Injectable()
export class PurchaseOrderFormService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: FlowSessionService,
    private readonly modules: ModuleAccessService,
    private readonly registry: ToolRegistry,
    private readonly config: ConfigService,
  ) {}

  /** The form is sent only when its Flow has been published and its id is set (WHATSAPP_FLOW_PURCHASE_ORDER_ID). */
  isAvailable(companyId: string): boolean {
    return Boolean(this.flowId()) && flowsOpenTo(this.config, companyId);
  }

  private flowId(): string {
    return this.config.get<string>('WHATSAPP_FLOW_PURCHASE_ORDER_ID')?.trim() ?? '';
  }

  private mode(): 'draft' | 'published' {
    return this.config.get<string>('WHATSAPP_FLOWS_MODE')?.trim().toLowerCase() === 'draft' ? 'draft' : 'published';
  }

  /** The person may create purchase orders, and the module is on: checked before anything is read, and again when the form is answered. */
  async mayCreate(user: RequestUser): Promise<boolean> {
    if (ToolRegistry.missingPermission(user, this.registry.get('create_purchase_order'))) return false;
    return Boolean(user.companyId) && (await this.modules.isEnabled(user.companyId!, user.shopId ?? null, 'purchase-orders'));
  }

  /** The form as a reply, or null when it cannot be offered (not set up, not allowed, module off, no warehouse): the caller carries on in chat. */
  async open(link: UserChannelLink, user: RequestUser, conversationId: string, prefill: PurchaseOrderPrefill = {}): Promise<OutboundReply | null> {
    if (!this.isAvailable(link.companyId) || !(await this.mayCreate(user))) return null;
    const lists = await this.loadLists(user);
    if (lists.warehouses.length === 0) return null;
    const { data, offer } = this.buildForm(lists, prefill, user.shopId ?? null);
    const { token } = await this.sessions.open({ link, conversationId, flowKey: PURCHASE_ORDER_FLOW, context: offer as unknown as Prisma.InputJsonValue });
    return { body: INTRO, flow: { flowKey: PURCHASE_ORDER_FLOW, flowId: this.flowId(), token, cta: CTA, screen: PURCHASE_ORDER_SCREEN, data: data as unknown as Record<string, unknown>, mode: this.mode() } };
  }

  /** Reads the lists as this person: the company's active suppliers, and only the shops they may act in. */
  async loadLists(user: RequestUser): Promise<PurchaseOrderLists> {
    const shopIds = accessibleShopIds(user);
    const [suppliers, shops] = await Promise.all([
      // One place is kept for "Other": the dropdown holds 200.
      this.prisma.supplier.findMany({ where: { companyId: user.companyId!, isActive: true }, select: { id: true, supplierName: true }, orderBy: { supplierName: 'asc' }, take: FLOW_LIMITS.options - 1 }),
      shopIds.length ? this.prisma.shop.findMany({ where: { id: { in: shopIds }, isActive: true }, select: { id: true, shopName: true }, orderBy: { shopName: 'asc' }, take: FLOW_LIMITS.options }) : Promise.resolve([] as Array<{ id: string; shopName: string }>),
    ]);
    return { suppliers: suppliers.map((s) => ({ id: s.id, name: s.supplierName })), warehouses: shops.map((s) => ({ id: s.id, name: s.shopName })) };
  }

  /** The screen's data and what was offered. A starting value that was not offered is dropped, never trusted. */
  buildForm(lists: PurchaseOrderLists, prefill: PurchaseOrderPrefill, defaultShopId: string | null): { data: PurchaseOrderData; offer: PurchaseOrderOffer } {
    const suppliers = lists.suppliers.slice(0, FLOW_LIMITS.options - 1);
    const warehouses = lists.warehouses.slice(0, FLOW_LIMITS.options);

    const listed = suppliers.find((s) => s.id === prefill.supplierId);
    // A supplier named but not in the list starts as "Other", with the name filled in.
    const initSupplier = listed ? listed.id : prefill.supplierName ? OTHER_SUPPLIER.id : '';
    const warehouse = warehouses.find((w) => w.id === prefill.warehouseId) ?? warehouses.find((w) => w.id === defaultShopId) ?? (warehouses.length === 1 ? warehouses[0] : undefined);

    const data: PurchaseOrderData = {
      suppliers: [...suppliers.map((s) => ({ id: s.id, title: optionTitle(s.name) })), OTHER_SUPPLIER],
      warehouses: warehouses.map((w) => ({ id: w.id, title: optionTitle(w.name) })),
      init_supplier: initSupplier,
      init_supplier_name: initSupplier === OTHER_SUPPLIER.id ? (prefill.supplierName ?? '').slice(0, 120) : '',
      init_warehouse: warehouse?.id ?? '',
      init_items: (prefill.items ?? '').slice(0, ITEMS_MAX_CHARS),
      init_remarks: (prefill.remarks ?? '').slice(0, 120),
    };
    return { data, offer: { suppliers: suppliers.map((s) => s.id), warehouses: warehouses.map((w) => w.id) } };
  }
}
