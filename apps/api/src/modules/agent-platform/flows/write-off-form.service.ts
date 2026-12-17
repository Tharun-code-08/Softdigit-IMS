import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma, UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { ToolRegistry } from '../ai/tools/tool-registry';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { FLOW_LIMITS, optionTitle } from './flow-json-limits';
import { FlowSessionService } from './flow-session.service';
import { flowsOpenTo } from './flow-access';
import type { WriteOffOffer, WriteOffPrefill } from './write-off-answer';
import { WRITE_OFF_FLOW, WRITE_OFF_REASONS, WRITE_OFF_SCREEN, type WriteOffData } from './write-off.flow';
import { loadWarehouses } from './warehouses';

const CTA = 'Write off stock';
const INTRO = 'I’ll open a short form for the write-off: the warehouse, the product, how many, and why. You review it here first; approving takes the stock off right away.';

/**
 * Opens the "Write off stock" form: the warehouses this person may act in, the product typed, the reasons from a short list. The
 * session remembers the ids it offered. The form never changes stock: its answer becomes the assistant's write-off draft, which says
 * that approving posts it.
 */
@Injectable()
export class WriteOffFormService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: FlowSessionService,
    private readonly registry: ToolRegistry,
    private readonly config: ConfigService,
  ) {}

  isAvailable(companyId: string): boolean {
    return Boolean(this.flowId()) && flowsOpenTo(this.config, companyId);
  }

  private flowId(): string {
    return this.config.get<string>('WHATSAPP_FLOW_WRITE_OFF_ID')?.trim() ?? '';
  }

  private mode(): 'draft' | 'published' {
    return this.config.get<string>('WHATSAPP_FLOWS_MODE')?.trim().toLowerCase() === 'draft' ? 'draft' : 'published';
  }

  /** The person may write stock off (the app's own permission); checked before anything is read, and again when the form is answered. */
  mayCreate(user: RequestUser): boolean {
    return !ToolRegistry.missingPermission(user, this.registry.get('write_off_stock'));
  }

  /** The form as a reply, or null when it cannot be offered (not set up, not allowed, no warehouse): the caller carries on in chat. */
  async open(link: UserChannelLink, user: RequestUser, conversationId: string, prefill: WriteOffPrefill = {}): Promise<OutboundReply | null> {
    if (!this.isAvailable(link.companyId) || !this.mayCreate(user)) return null;
    const warehouses = await loadWarehouses(this.prisma, user);
    if (warehouses.length === 0) return null;
    const { data, offer } = this.buildForm(warehouses, prefill, user.shopId ?? null);
    const { token } = await this.sessions.open({ link, conversationId, flowKey: WRITE_OFF_FLOW, context: offer as unknown as Prisma.InputJsonValue });
    return { body: INTRO, flow: { flowKey: WRITE_OFF_FLOW, flowId: this.flowId(), token, cta: CTA, screen: WRITE_OFF_SCREEN, data: data as unknown as Record<string, unknown>, mode: this.mode() } };
  }

  /** The screen's data and what was offered. A starting value that was not offered is dropped, never trusted. */
  buildForm(all: Array<{ id: string; name: string }>, prefill: WriteOffPrefill, defaultShopId: string | null): { data: WriteOffData; offer: WriteOffOffer } {
    const warehouses = all.slice(0, FLOW_LIMITS.options);
    const warehouse = warehouses.find((w) => w.id === prefill.warehouseId) ?? warehouses.find((w) => w.id === defaultShopId) ?? (warehouses.length === 1 ? warehouses[0] : undefined);
    const data: WriteOffData = {
      warehouses: warehouses.map((w) => ({ id: w.id, title: optionTitle(w.name) })),
      reasons: [...WRITE_OFF_REASONS],
      init_warehouse: warehouse?.id ?? '',
      init_product: (prefill.product ?? '').slice(0, 120),
      init_quantity: (prefill.quantity ?? '').slice(0, 20),
      init_reason: WRITE_OFF_REASONS.find((r) => r.id === prefill.reasonId)?.id ?? '',
      init_remarks: (prefill.remarks ?? '').slice(0, 120),
    };
    return { data, offer: { warehouses: warehouses.map((w) => w.id) } };
  }
}
