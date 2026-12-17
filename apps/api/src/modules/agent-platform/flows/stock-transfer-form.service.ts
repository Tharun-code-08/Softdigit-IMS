import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma, UserChannelLink } from '@prisma/client';
import { ModuleAccessService } from '@/common/config/module-access.service';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { ToolRegistry } from '../ai/tools/tool-registry';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { FLOW_LIMITS, optionTitle } from './flow-json-limits';
import { FlowSessionService } from './flow-session.service';
import { flowsOpenTo } from './flow-access';
import type { StockTransferOffer, StockTransferPrefill } from './stock-transfer-answer';
import { STOCK_TRANSFER_FLOW, STOCK_TRANSFER_SCREEN, TRANSFER_ITEMS_MAX_CHARS, type StockTransferData } from './stock-transfer.flow';
import { loadWarehouses } from './warehouses';

const CTA = 'Stock transfer';
const INTRO = 'I’ll open a short form for the transfer: where the goods go from and to, and the items. You review it here first; the stock moves only when you post it.';

/**
 * Opens the "Stock transfer" form: the warehouses this person may act in (a transfer needs two). The session remembers the ids it
 * offered. The form never moves stock: its answer becomes the assistant's transfer draft, and a second approval posts it.
 */
@Injectable()
export class StockTransferFormService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: FlowSessionService,
    private readonly modules: ModuleAccessService,
    private readonly registry: ToolRegistry,
    private readonly config: ConfigService,
  ) {}

  isAvailable(companyId: string): boolean {
    return Boolean(this.flowId()) && flowsOpenTo(this.config, companyId);
  }

  private flowId(): string {
    return this.config.get<string>('WHATSAPP_FLOW_STOCK_TRANSFER_ID')?.trim() ?? '';
  }

  private mode(): 'draft' | 'published' {
    return this.config.get<string>('WHATSAPP_FLOWS_MODE')?.trim().toLowerCase() === 'draft' ? 'draft' : 'published';
  }

  /** The person may create stock transfers, and the module is on: checked before anything is read, and again when the form is answered. */
  async mayCreate(user: RequestUser): Promise<boolean> {
    if (ToolRegistry.missingPermission(user, this.registry.get('create_stock_transfer'))) return false;
    return Boolean(user.companyId) && (await this.modules.isEnabled(user.companyId!, user.shopId ?? null, 'stock-transfers'));
  }

  /** The form as a reply, or null when it cannot be offered (not set up, not allowed, module off, fewer than two warehouses): the caller carries on in chat. */
  async open(link: UserChannelLink, user: RequestUser, conversationId: string, prefill: StockTransferPrefill = {}): Promise<OutboundReply | null> {
    if (!this.isAvailable(link.companyId) || !(await this.mayCreate(user))) return null;
    const warehouses = await loadWarehouses(this.prisma, user);
    if (warehouses.length < 2) return null;
    const { data, offer } = this.buildForm(warehouses, prefill, user.shopId ?? null);
    const { token } = await this.sessions.open({ link, conversationId, flowKey: STOCK_TRANSFER_FLOW, context: offer as unknown as Prisma.InputJsonValue });
    return { body: INTRO, flow: { flowKey: STOCK_TRANSFER_FLOW, flowId: this.flowId(), token, cta: CTA, screen: STOCK_TRANSFER_SCREEN, data: data as unknown as Record<string, unknown>, mode: this.mode() } };
  }

  /** The screen's data and what was offered. A starting value that was not offered is dropped, never trusted; "from" starts as the person's own warehouse. */
  buildForm(all: Array<{ id: string; name: string }>, prefill: StockTransferPrefill, defaultShopId: string | null): { data: StockTransferData; offer: StockTransferOffer } {
    const warehouses = all.slice(0, FLOW_LIMITS.options);
    const has = (id?: string) => warehouses.find((w) => w.id === id)?.id;
    const data: StockTransferData = {
      warehouses: warehouses.map((w) => ({ id: w.id, title: optionTitle(w.name) })),
      init_from: has(prefill.fromId) ?? (prefill.fromId || prefill.toId ? '' : (has(defaultShopId ?? undefined) ?? '')),
      init_to: has(prefill.toId) ?? '',
      init_items: (prefill.items ?? '').slice(0, TRANSFER_ITEMS_MAX_CHARS),
      init_notes: (prefill.notes ?? '').slice(0, 120),
    };
    return { data, offer: { warehouses: warehouses.map((w) => w.id) } };
  }
}
