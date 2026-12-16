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
import type { InvoiceOffer, InvoicePrefill } from './invoice-answer';
import { INVOICE_FLOW, INVOICE_SCREEN, type InvoiceData } from './invoice.flow';

const CTA = 'New invoice';
const INTRO = 'I’ll open a short form for the invoice: pick the customer and give the total. You review it here first. Approving issues the invoice.';

export type InvoiceLists = { customers: Array<{ id: string; name: string; shopName: string }>; manyShops: boolean };

/**
 * Opens the "New invoice" form: the customers of the shops this person may act in (at most 200). The invoice is raised in the chosen
 * customer's warehouse, so there is no warehouse field. The session remembers the ids it offered. The form never issues an invoice: its
 * answer becomes the same invoice draft the assistant makes, which says plainly that approving issues it.
 */
@Injectable()
export class InvoiceFormService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: FlowSessionService,
    private readonly modules: ModuleAccessService,
    private readonly registry: ToolRegistry,
    private readonly config: ConfigService,
  ) {}

  /** The form is sent only when its Flow has been published and its id is set (WHATSAPP_FLOW_INVOICE_ID). */
  isAvailable(companyId: string): boolean {
    return Boolean(this.flowId()) && flowsOpenTo(this.config, companyId);
  }

  private flowId(): string {
    return this.config.get<string>('WHATSAPP_FLOW_INVOICE_ID')?.trim() ?? '';
  }

  private mode(): 'draft' | 'published' {
    return this.config.get<string>('WHATSAPP_FLOWS_MODE')?.trim().toLowerCase() === 'draft' ? 'draft' : 'published';
  }

  /** The person may create invoices, and the module is on: checked before anything is read, and again when the form is answered. */
  async mayCreate(user: RequestUser): Promise<boolean> {
    if (ToolRegistry.missingPermission(user, this.registry.get('create_invoice'))) return false;
    return Boolean(user.companyId) && (await this.modules.isEnabled(user.companyId!, user.shopId ?? null, 'invoices'));
  }

  /** The form as a reply, or null when it cannot be offered (not set up, not allowed, module off, no customer): the caller carries on in chat. */
  async open(link: UserChannelLink, user: RequestUser, conversationId: string, prefill: InvoicePrefill = {}): Promise<OutboundReply | null> {
    if (!this.isAvailable(link.companyId) || !(await this.mayCreate(user))) return null;
    const lists = await this.loadLists(user);
    if (lists.customers.length === 0) return null;
    const { data, offer } = this.buildForm(lists, prefill);
    const { token } = await this.sessions.open({ link, conversationId, flowKey: INVOICE_FLOW, context: offer as unknown as Prisma.InputJsonValue });
    return { body: INTRO, flow: { flowKey: INVOICE_FLOW, flowId: this.flowId(), token, cta: CTA, screen: INVOICE_SCREEN, data: data as unknown as Record<string, unknown>, mode: this.mode() } };
  }

  /** Reads the lists as this person: the active customers of the shops they may act in, in their company. */
  async loadLists(user: RequestUser): Promise<InvoiceLists> {
    const shopIds = accessibleShopIds(user);
    if (shopIds.length === 0) return { customers: [], manyShops: false };
    const customers = await this.prisma.customer.findMany({
      where: { shopId: { in: shopIds }, isActive: true, shop: { companyId: user.companyId!, isActive: true } },
      select: { id: true, customerName: true, shop: { select: { shopName: true } } },
      orderBy: { customerName: 'asc' },
      take: FLOW_LIMITS.options,
    });
    return { customers: customers.map((c) => ({ id: c.id, name: c.customerName, shopName: c.shop.shopName })), manyShops: shopIds.length > 1 };
  }

  /** The screen's data and what was offered. A starting value that was not offered is dropped, never trusted. */
  buildForm(lists: InvoiceLists, prefill: InvoicePrefill): { data: InvoiceData; offer: InvoiceOffer } {
    const customers = lists.customers.slice(0, FLOW_LIMITS.options);
    const listed = customers.find((c) => c.id === prefill.customerId);
    const title = (c: InvoiceLists['customers'][number]) => optionTitle(lists.manyShops ? `${c.name} · ${c.shopName}` : c.name);
    const data: InvoiceData = {
      customers: customers.map((c) => ({ id: c.id, title: title(c) })),
      init_customer: listed?.id ?? '',
      init_total: (prefill.total ?? '').slice(0, 20),
      init_due_date: (prefill.dueDate ?? '').slice(0, 10),
      init_remarks: (prefill.remarks ?? '').slice(0, 120),
    };
    return { data, offer: { customers: customers.map((c) => c.id) } };
  }
}
