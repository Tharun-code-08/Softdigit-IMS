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
import { LIST_DOCS, LIST_ITEMS_MAX_CHARS, type ListDocData, type ListDocKind, type ListDocOffer, type ListDocPrefill } from './list-document';
import { loadWarehouses } from './warehouses';

type Party = { id: string; name: string; shopName?: string };
export type ListDocLists = { parties: Party[]; warehouses: Array<{ id: string; name: string }>; manyShops: boolean };

/**
 * Opens a stock count, customer return or supplier return form. The lists are read as this person: warehouses they may act in,
 * customers of those warehouses, the company's suppliers. The session remembers the ids it offered. A form never creates anything:
 * its answer becomes the same draft a typed or photographed list makes, with the same review and approval.
 */
@Injectable()
export class ListDocumentFormService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: FlowSessionService,
    private readonly modules: ModuleAccessService,
    private readonly registry: ToolRegistry,
    private readonly config: ConfigService,
  ) {}

  /** The form is sent only when its Flow has been published and its id is set (one setting per kind). */
  isAvailable(kind: ListDocKind, companyId: string): boolean {
    return Boolean(this.flowId(kind)) && flowsOpenTo(this.config, companyId);
  }

  private flowId(kind: ListDocKind): string {
    return this.config.get<string>(LIST_DOCS[kind].settingKey)?.trim() ?? '';
  }

  private mode(): 'draft' | 'published' {
    return this.config.get<string>('WHATSAPP_FLOWS_MODE')?.trim().toLowerCase() === 'draft' ? 'draft' : 'published';
  }

  /** The person may make this kind of draft (the assistant tool's permission), and the module is on: checked before anything is read, and again when the form is answered. */
  async mayCreate(kind: ListDocKind, user: RequestUser): Promise<boolean> {
    const spec = LIST_DOCS[kind];
    if (ToolRegistry.missingPermission(user, this.registry.get(spec.tool))) return false;
    return Boolean(user.companyId) && (await this.modules.isEnabled(user.companyId!, user.shopId ?? null, spec.module));
  }

  /** The form as a reply, or null when it cannot be offered (not set up, not allowed, module off, nothing to pick): the caller carries on in chat. */
  async open(kind: ListDocKind, link: UserChannelLink, user: RequestUser, conversationId: string, prefill: ListDocPrefill = {}): Promise<OutboundReply | null> {
    const spec = LIST_DOCS[kind];
    if (!this.isAvailable(kind, link.companyId) || !(await this.mayCreate(kind, user))) return null;
    const lists = await this.loadLists(kind, user);
    if ((spec.warehouse && lists.warehouses.length === 0) || (spec.party && lists.parties.length === 0)) return null;
    const { data, offer } = this.buildForm(kind, lists, prefill, user.shopId ?? null);
    const { token } = await this.sessions.open({ link, conversationId, flowKey: spec.flow, context: offer as unknown as Prisma.InputJsonValue });
    return { body: spec.intro, flow: { flowKey: spec.flow, flowId: this.flowId(kind), token, cta: spec.cta, screen: spec.screen, data: data as unknown as Record<string, unknown>, mode: this.mode() } };
  }

  async loadLists(kind: ListDocKind, user: RequestUser): Promise<ListDocLists> {
    const spec = LIST_DOCS[kind];
    const shopIds = accessibleShopIds(user);
    const warehouses = spec.warehouse ? await loadWarehouses(this.prisma, user) : [];
    let parties: Party[] = [];
    if (spec.party === 'customer' && shopIds.length) {
      const rows = await this.prisma.customer.findMany({ where: { shopId: { in: shopIds }, isActive: true, shop: { companyId: user.companyId!, isActive: true } }, select: { id: true, customerName: true, shop: { select: { shopName: true } } }, orderBy: { customerName: 'asc' }, take: FLOW_LIMITS.options });
      parties = rows.map((c) => ({ id: c.id, name: c.customerName, shopName: c.shop.shopName }));
    } else if (spec.party === 'supplier') {
      const rows = await this.prisma.supplier.findMany({ where: { companyId: user.companyId!, isActive: true }, select: { id: true, supplierName: true }, orderBy: { supplierName: 'asc' }, take: FLOW_LIMITS.options });
      parties = rows.map((s) => ({ id: s.id, name: s.supplierName }));
    }
    return { parties, warehouses, manyShops: shopIds.length > 1 };
  }

  /** The screen's data and what was offered. A starting value that was not offered is dropped, never trusted. */
  buildForm(kind: ListDocKind, lists: ListDocLists, prefill: ListDocPrefill, defaultShopId: string | null): { data: ListDocData; offer: ListDocOffer } {
    const spec = LIST_DOCS[kind];
    const parties = lists.parties.slice(0, FLOW_LIMITS.options);
    const warehouses = lists.warehouses.slice(0, FLOW_LIMITS.options);
    const partyTitle = (p: Party) => optionTitle(lists.manyShops && p.shopName ? `${p.name} · ${p.shopName}` : p.name);
    const warehouse = warehouses.find((w) => w.id === prefill.warehouseId) ?? warehouses.find((w) => w.id === defaultShopId) ?? (warehouses.length === 1 ? warehouses[0] : undefined);
    const data: ListDocData = {
      ...(spec.party ? { parties: parties.map((p) => ({ id: p.id, title: partyTitle(p) })), init_party: parties.find((p) => p.id === prefill.partyId)?.id ?? '' } : {}),
      ...(spec.warehouse ? { warehouses: warehouses.map((w) => ({ id: w.id, title: optionTitle(w.name) })), init_warehouse: warehouse?.id ?? '' } : {}),
      init_items: (prefill.items ?? '').slice(0, LIST_ITEMS_MAX_CHARS),
      init_remarks: (prefill.remarks ?? '').slice(0, 120),
    };
    const offer: ListDocOffer = { ...(spec.party ? { parties: parties.map((p) => p.id) } : {}), ...(spec.warehouse ? { warehouses: warehouses.map((w) => w.id) } : {}) };
    return { data, offer };
  }
}
