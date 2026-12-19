import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma, UserChannelLink } from '@prisma/client';
import { ModuleAccessService } from '@/common/config/module-access.service';
import type { RequestUser } from '@/common/types/request-user';
import { PurchaseOrdersService } from '@/modules/purchase-orders/purchase-orders.service';
import { PrismaService } from '@/prisma/prisma.service';
import { ToolRegistry } from '../ai/tools/tool-registry';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { numberRank } from '../menu/document-request';
import { FLOW_LIMITS, optionTitle } from './flow-json-limits';
import { FlowSessionService } from './flow-session.service';
import { flowsOpenTo } from './flow-access';
import { formatReceiveText, type ReceivableLine, type ReceiveContext, type ReceivePrefill } from './receive-lines';
import { RECEIVE_GOODS_FLOW, RECEIVE_GOODS_SCREEN, type ReceiveGoodsData } from './receive-goods.flow';

const CTA = 'Receive goods';
const NOTE = 'Change each quantity to what arrived. Use 0 for what did not. Add a batch and an expiry date after the quantity if you need them.';

/** What the purchase orders service returns for one order, as far as the form needs it. */
type PoView = {
  id: string;
  poNumber: string;
  status: string;
  supplier: string;
  shopId: string;
  items: Array<{ productId: string; orderQty: unknown; rate: unknown; product?: { description?: string; productCode?: string | null; uom?: string | null } | null }>;
  receiptProgress?: Array<{ productId: string; remainingQty: unknown }>;
};

type PoRow = { id: string; poNumber: string; supplier: string; poDate?: unknown; items?: unknown[]; receiptProgress?: Array<{ remainingQty: unknown }> };

/** A purchase order that still has something to receive, as the chat lists it. */
export type ReceivablePo = { id: string; poNumber: string; supplier: string; linesLeft: number; date: Date | null };

/**
 * Opens the "Receive goods" form for one purchase order, as that person: the order's lines that are still to receive go into the items
 * box, the storage locations of the order's warehouse into the dropdown, and the session remembers the order, what was offered and what
 * was shown. The form never creates a receipt: its answer becomes a goods receipt draft, approved in the chat, and posting to stock is a
 * separate approval after that.
 */
@Injectable()
export class ReceiveGoodsFormService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly purchaseOrders: PurchaseOrdersService,
    private readonly sessions: FlowSessionService,
    private readonly modules: ModuleAccessService,
    private readonly registry: ToolRegistry,
    private readonly config: ConfigService,
  ) {}

  /** The form is sent only when its Flow has been published and its id is set (WHATSAPP_FLOW_RECEIVE_GOODS_ID). */
  isAvailable(companyId: string): boolean {
    return Boolean(this.flowId()) && flowsOpenTo(this.config, companyId);
  }

  private flowId(): string {
    return this.config.get<string>('WHATSAPP_FLOW_RECEIVE_GOODS_ID')?.trim() ?? '';
  }

  private mode(): 'draft' | 'published' {
    return this.config.get<string>('WHATSAPP_FLOWS_MODE')?.trim().toLowerCase() === 'draft' ? 'draft' : 'published';
  }

  /** The person may create goods receipts, and the module is on: checked before anything is read, and again when the form is answered. */
  async mayReceive(user: RequestUser): Promise<boolean> {
    if (ToolRegistry.missingPermission(user, this.registry.get('create_goods_receipt'))) return false;
    return Boolean(user.companyId) && (await this.modules.isEnabled(user.companyId!, user.shopId ?? null, 'goods-receipts'));
  }

  /**
   * The form as a reply; a line when the order cannot be received (not theirs, gone, not confirmed, already received); null when the
   * form cannot be offered (not set up, not allowed), and the caller carries on in chat.
   */
  async open(link: UserChannelLink, user: RequestUser, conversationId: string, poId: string, prefill: ReceivePrefill = {}): Promise<OutboundReply | null> {
    if (!this.isAvailable(link.companyId) || !(await this.mayReceive(user))) return null;
    let po: PoView;
    try {
      po = (await this.purchaseOrders.get(user, poId)) as unknown as PoView;
    } catch (err) {
      if (err instanceof NotFoundException) return { body: 'I couldn’t find that purchase order any more.' };
      throw err;
    }
    if (po.status !== 'CONFIRMED') return { body: `Purchase order ${po.poNumber} is ${po.status.toLowerCase()}: only confirmed orders can be received.` };

    const lines = await this.receivableLines(po);
    if (lines.length === 0) return { body: `Purchase order ${po.poNumber} is already fully received: there is nothing left to receive.` };
    const locations = await this.prisma.storageLocation.findMany({ where: { shopId: po.shopId, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } });

    const { data, context } = this.buildForm(po, lines, locations, prefill);
    const { token } = await this.sessions.open({ link, conversationId, flowKey: RECEIVE_GOODS_FLOW, context: context as unknown as Prisma.InputJsonValue });
    const body = `I’ll open ${po.poNumber} from ${po.supplier} so you can say what arrived. You review the receipt here before it is created.`;
    return { body, flow: { flowKey: RECEIVE_GOODS_FLOW, flowId: this.flowId(), token, cta: CTA, screen: RECEIVE_GOODS_SCREEN, data: data as unknown as Record<string, unknown>, mode: this.mode() } };
  }

  /** The order's lines that still have something to receive, numbered 1, 2, 3... in the order's own order, with what the draft needs. */
  async receivableLines(po: PoView): Promise<ReceivableLine[]> {
    const progress = new Map((po.receiptProgress ?? []).map((r) => [r.productId, Number(r.remainingQty)]));
    const known = (po.receiptProgress ?? []).length > 0;
    const left = (item: PoView['items'][number]) => (known ? (progress.get(item.productId) ?? 0) : Number(item.orderQty));
    const open = po.items.filter((item) => left(item) > 0);
    if (open.length === 0) return [];
    const products = await this.prisma.product.findMany({ where: { id: { in: open.map((i) => i.productId) } }, select: { id: true, uom: true, isSerialised: true, expiryTracking: true } });
    const byId = new Map(products.map((p) => [p.id, p]));
    return open.map((item, index) => {
      const product = byId.get(item.productId);
      return {
        n: index + 1,
        productId: item.productId,
        name: item.product?.description ?? 'Product',
        remaining: left(item),
        rate: Number(item.rate),
        uom: product?.uom ?? item.product?.uom ?? 'NOS',
        serialised: Boolean(product?.isSerialised),
        expiry: (product?.expiryTracking as ReceivableLine['expiry'] | undefined) ?? 'NONE',
      };
    });
  }

  /** The screen's data and what the session remembers. A starting value that was not offered is dropped, never trusted. */
  buildForm(po: Pick<PoView, 'id' | 'poNumber' | 'shopId'>, lines: ReceivableLine[], locations: Array<{ id: string; code: string; name: string | null }>, prefill: ReceivePrefill): { data: ReceiveGoodsData; context: ReceiveContext } {
    const shown = formatReceiveText(lines);
    const options = locations.slice(0, FLOW_LIMITS.options);
    const several = options.length > 1;
    const chosen = options.find((l) => l.id === prefill.storageLocationId) ?? (options.length === 1 ? options[0] : undefined);
    const more = lines.length > shown.shown ? ` Showing the first ${shown.shown} of ${lines.length} lines: the rest stay on the order for the next receipt.` : '';
    const heading = `Receive goods against ${po.poNumber}`;
    const data: ReceiveGoodsData = {
      heading: heading.length <= FLOW_LIMITS.heading ? heading : `${heading.slice(0, FLOW_LIMITS.heading - 1).trimEnd()}…`,
      note: `${NOTE}${more}`,
      // A dropdown holds at least one option, even hidden.
      storage_locations: options.length ? options.map((l) => ({ id: l.id, title: optionTitle(l.name?.trim() || l.code) })) : [{ id: 'none', title: 'No storage location' }],
      storage_visible: several,
      storage_required: several,
      init_storage: chosen?.id ?? '',
      init_supplier_ref: (prefill.supplierRef ?? '').slice(0, 60),
      init_items: prefill.items ?? shown.text,
      init_remarks: (prefill.remarks ?? '').slice(0, 120),
    };
    return { data, context: { poId: po.id, poNumber: po.poNumber, shopId: po.shopId, locations: options.map((l) => l.id), lines, shown: shown.shown } };
  }

  /**
   * Purchase orders that can still be received, newest first, as the chat lists them (at most 10). With `number`, only the order that
   * number means ("42" is PO-00042, not PO-00142).
   */
  async findReceivable(user: RequestUser, number?: string): Promise<ReceivablePo[]> {
    const query = number?.trim();
    const pages = await Promise.all(
      (['CONFIRMED', 'PARTIALLY_RECEIVED'] as const).map((lifecycle) => this.purchaseOrders.list(user, { lifecycle, limit: query ? 40 : 10, ...(query ? { search: query } : {}) } as never) as Promise<{ data?: PoRow[] }>),
    );
    let found = pages.flatMap((p) => p.data ?? []).map((row): ReceivablePo => {
      const progress = row.receiptProgress ?? [];
      const linesLeft = progress.length ? progress.filter((r) => Number(r.remainingQty) > 0).length : (row.items?.length ?? 0);
      const date = row.poDate ? new Date(row.poDate as string) : null;
      return { id: row.id, poNumber: row.poNumber, supplier: row.supplier, linesLeft, date: date && !Number.isNaN(date.getTime()) ? date : null };
    });
    found = found.filter((p) => p.linesLeft > 0);
    if (query) {
      const ranked = found.map((p) => ({ p, rank: numberRank(p.poNumber, query) })).filter((r) => r.rank < 2);
      const best = Math.min(...ranked.map((r) => r.rank), 2);
      found = ranked.filter((r) => r.rank === best).map((r) => r.p);
    }
    return found.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0)).slice(0, 10);
  }
}
