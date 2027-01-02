import { Injectable, OnModuleInit } from '@nestjs/common';
import { leftOnLines } from '@/common/purchasing/order-progress';
import { receiptRate, receivedWithoutGst } from '@/common/purchasing/receipt-rate';
import type { RequestUser } from '@/common/types/request-user';
import { GoodsReceiptsService } from '@/modules/goods-receipts/goods-receipts.service';
import { ProductsService } from '@/modules/products/products.service';
import { sameUnit } from '@/modules/units/unit-words';
import { PurchaseOrdersService } from '@/modules/purchase-orders/purchase-orders.service';
import { ShopsService } from '@/modules/shops/shops.service';
import { StorageLocationsService } from '@/modules/storage-locations/storage-locations.service';
import { AgentTaskService } from '../../../tasks/agent-task.service';
import { TaskExecutorService } from '../../../tasks/task-executor.service';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { businessToday } from '../business-date';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { ToolRefusal } from '../tool-refusal';
import { ProductFinderService, isNotFound } from '../product-finder.service';
import { PartyFinderService, nameAndSaid } from '../party-finder.service';
import { allFound, askAll, notUsable, readLines, settleLines, toTyped, type ReadLine } from '../order-lines';
import { TypedReadingService } from '../../../reading/typed-reading.service';
import { documentDate, saidExpiry, saidRate } from '../said-values';

const CREATE_GR = 'purchase.create_gr';
const RECEIVE_PO = 'purchase.receive_po';
const POST_GR = 'purchase.post_gr';

type DraftLineInput = {
  product_id?: unknown;
  product_query?: unknown;
  quantity?: unknown;
  purchase_rate?: unknown;
  uom?: unknown;
  batch_number?: unknown;
  expiry_date?: unknown;
};

type ResolvedLine = {
  productId: string;
  label: string;
  quantity: number;
  purchaseRate: number;
  uom: string;
  /** The quantity as the person checks it, when it was written in another unit. */
  shown?: string;
  batchNumber?: string;
  expiryDate?: string;
};

type GrDetail = {
  id: string;
  grNumber: string;
  status: string;
  supplierName?: string;
  shop?: { shopName?: string };
  items?: Array<{ quantity: unknown; uom?: string; batchNumber?: string | null; product?: { description?: string } }>;
};

type GrResult = {
  id?: string;
  grNumber?: string;
  items?: Array<{ lineValue?: unknown }>;
};

type ProductRow = {
  expiryTracking?: string;
  id: string;
  productCode?: string;
  description?: string;
  uom?: string;
  purchasePrice?: unknown;
};

type StorageLocationRow = {
  id: string;
  code?: string;
  name?: string;
  isActive?: boolean;
};

type PoDetail = {
  id: string;
  poNumber: string;
  status: string;
  supplier: string;
  shopId: string;
  /** The GST of the lines stands in them, and whether the prices include it. */
  remarks?: string | null;
  items: Array<{
    productId: string;
    orderQty: number;
    rate: number;
    entryRate?: number | null;
    entryUom?: string | null;
    entryFactor?: number | null;
    product?: { id: string; productCode?: string; description?: string };
  }>;
  receiptProgress?: Array<{
    productId: string;
    orderedQty: number;
    receivedQty: number;
    remainingQty: number;
  }>;
};

function money(value: unknown): string {
  const num = Number(value ?? 0);
  return `₹${Number.isFinite(num) ? num.toLocaleString('en-IN') : String(value)}`;
}

/** What a stock unit of this product costs by the order, or null when it is not on one. */
function orderCost(order: PoDetail | null, productId: string): number | null {
  if (!order) return null;
  const at = order.items.findIndex((item) => item.productId === productId);
  return at < 0 ? null : receiptRate(order, at);
}

/**
 * A price that was said and is the one on the order, for a stock unit or for a box, has the GST in it that the order has: it is
 * taken off, or it would go into the stock value. Any other price is taken as it was said.
 */
function saidWithoutGst(line: ReadLine, order: PoDetail | null): ReadLine {
  const { found, raw } = line;
  if (!order || isNotFound(found) || !receivedWithoutGst(order)) return line;
  const { rate, per } = saidRate(raw.purchase_rate);
  const isSaid = (price?: number | null) => price != null && Number(price) === rate;
  const at = order.items.findIndex((item) => item.productId === found.id && (isSaid(item.rate) || isSaid(item.entryRate)));
  if (at < 0) return line;
  const inOne = isSaid(order.items[at].rate) ? 1 : Number(order.items[at].entryFactor ?? 1);
  const cost = Math.round(receiptRate(order, at) * inOne * 10_000) / 10_000;
  return { ...line, raw: { ...raw, purchase_rate: per ? `${cost}/${per}` : cost } };
}

/** A box of the order holds what it held when it was ordered, as the receipt will count it, also where the product's box was changed since. */
function inOrderedBoxes(line: ReadLine, order: PoDetail | null): ReadLine {
  const { found } = line;
  if (!order || isNotFound(found)) return line;
  const sizes = order.items.filter((item) => item.productId === found.id && item.entryUom && item.entryFactor).map((item) => ({ code: item.entryUom!, factor: Number(item.entryFactor) }));
  const clear = sizes.filter((one, at) => sizes.every((other) => other.code !== one.code || other.factor === one.factor) && sizes.findIndex((other) => other.code === one.code) === at);
  if (!clear.length) return line;
  const own = found.units ?? [];
  const ordered = clear.map(({ code, factor }) => ({ factor, uom: { code, wholeNumber: own.find((unit) => sameUnit(unit.uom.code, code))?.uom.wholeNumber } }));
  return { ...line, found: { ...found, units: [...ordered, ...own.filter((unit) => !clear.some(({ code }) => sameUnit(unit.uom.code, code)))] } };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Quantities have four decimals at most. */
const sumOf = (quantities: number[]): number => Math.round(quantities.reduce((sum, quantity) => sum + quantity, 0) * 10_000) / 10_000;

/**
 * Phase 3 write tools for goods receiving. The tool NEVER creates the GR:
 * it validates + resolves the request into a service-layer payload, stores it
 * as an AgentTask draft, and the user's explicit "approve" executes it through
 * GoodsReceiptsService with an idempotency key (same guards as the REST API,
 * including shop scope, storage-location validation, PO over-receive checks,
 * and AuditLog). The created GR is a DRAFT — stock only moves when it is
 * posted in the ERP, so the higher-stakes posting step stays a human action.
 */
@Injectable()
export class GoodsReceiptWriteToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly products: ProductsService,
    private readonly storageLocations: StorageLocationsService,
    private readonly shops: ShopsService,
    private readonly goodsReceipts: GoodsReceiptsService,
    private readonly purchaseOrders: PurchaseOrdersService,
    private readonly finder: ProductFinderService,
    private readonly typed: TypedReadingService,
    private readonly parties: PartyFinderService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'create_goods_receipt',
      id: CREATE_GR,
      description:
        'Draft a goods receipt (GRN) for the user to approve. This does NOT create the receipt — it creates a ' +
        'pending draft; the user must reply "approve" before anything is created, and even then the receipt is a ' +
        'DRAFT that must be posted in the ERP before stock changes. Each item needs product_query (the name or code as the person wrote it: the app finds the product, so never look it up first), or product_id when you already have it, plus quantity.' +
        " purchase_rate defaults to the price on the purchase order, or without one to the product's purchase price. " +
        'purchase_order_id may link the receipt to a CONFIRMED purchase order (quantities are validated against ' +
        'it). The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          supplier_name: { type: 'string', description: 'Supplier name as free text' },
          shop_id: { type: 'string', description: 'Warehouse/shop id (defaults to the user\'s shop)' },
          gr_date: { type: 'string', description: 'Receipt date YYYY-MM-DD (defaults to today; must not be in the future)' },
          purchase_order_id: { type: 'string', description: 'Optional purchase order id to receive against' },
          storage_location: { type: 'string', description: 'Storage location code or name (defaults to the shop\'s only active location)' },
          remarks: { type: 'string' },
          items: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: {
                product_id: { type: 'string' },
                product_query: { type: 'string', description: 'Product name or code, used when product_id is unknown' },
                quantity: { type: 'number', exclusiveMinimum: 0 },
                purchase_rate: { type: 'number', minimum: 0, description: 'Unit cost in ₹' },
                uom: { type: 'string', description: 'The unit written next to the quantity (kg, g, box, pkt, pcs, கிலோ...). Copy it as written and never convert it; leave it out when the person gave none' },
                batch_number: { type: 'string' },
                expiry_date: { type: 'string', description: 'Expiry date YYYY-MM-DD (needed only for products whose expiry dates are tracked, before the GR can be posted)' },
              },
              required: ['quantity'],
            },
          },
        },
        required: ['supplier_name', 'items'],
      },
      requiredPermission: 'goods_receipt:create',
      featureFlag: 'purchase',
      requiredModule: 'goods-receipts',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftGoodsReceipt(ctx, input),
    });

    this.registry.register({
      name: 'receive_purchase_order',
      id: RECEIVE_PO,
      description:
        'Draft a goods receipt for ALL remaining (not yet received) quantities of an existing purchase order — ' +
        'use when the user says "received PO-00012 in full", "PO-00012 arrived", "receive my last PO". Takes the ' +
        'PO number (e.g. PO-00012) or po_id. This does NOT create the receipt — the user must reply "approve", ' +
        'and even then the receipt is an ERP DRAFT that must be posted before stock changes. For a PARTIAL ' +
        'delivery use create_goods_receipt with explicit items instead. The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          po_number: { type: 'string', description: 'Purchase order number, e.g. PO-00012' },
          po_id: { type: 'string', description: 'Purchase order id, if known' },
          gr_date: { type: 'string', description: 'Receipt date YYYY-MM-DD (defaults to today)' },
          storage_location: { type: 'string', description: "Storage location code or name (defaults to the shop's only active location)" },
          remarks: { type: 'string' },
        },
      },
      requiredPermission: 'goods_receipt:create',
      featureFlag: 'purchase',
      requiredModule: 'goods-receipts',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftReceivePo(ctx, input),
    });

    this.executor.registerRunner({
      name: CREATE_GR,
      run: (user, payload, task, step) =>
        this.goodsReceipts.create(user, {
          ...(payload as never as Parameters<GoodsReceiptsService['create']>[1]),
          // Deterministic per step: a re-run after a transient failure returns
          // the already-created GR instead of creating a duplicate.
          idempotencyKey: `agent-task:${task.id}:${step.order}`,
        }),
      verify: (result) => {
        const gr = result as GrResult;
        if (!gr?.id || !gr?.grNumber) {
          throw new Error('GR creation returned an unexpected result shape');
        }
      },
      describe: (result) => {
        const gr = result as GrResult;
        const total = (gr.items ?? []).reduce((sum, line) => sum + Number(line.lineValue ?? 0), 0);
        return `✅ Goods receipt *${gr.grNumber}* created as a draft (total ${money(total)}). Tap *Post to stock* to add the goods to your stock.`;
      },
    });

    this.registry.register({
      name: 'post_goods_receipt',
      id: POST_GR,
      description:
        'Draft POSTING a goods receipt that was created as a draft, which puts its goods into stock. Use when the user says "post GR-00012" ' +
        'or taps to post a receipt. Takes the receipt number (e.g. GR-00012) or gr_id. This does NOT post it: the user must reply "approve" ' +
        'first. Only a receipt that is still a draft can be posted. The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          gr_number: { type: 'string', description: 'Goods receipt number, e.g. GR-00012' },
          gr_id: { type: 'string', description: 'Goods receipt id, if known' },
        },
      },
      requiredPermission: 'goods_receipt:create',
      featureFlag: 'purchase',
      requiredModule: 'goods-receipts',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftPostGoodsReceipt(ctx, input),
    });

    this.executor.registerRunner({
      name: POST_GR,
      run: (user, payload, task, step) =>
        // The same service the Goods receipts page uses, with a key per step: posting twice posts once.
        this.goodsReceipts.post(user, (payload as { goodsReceiptId: string }).goodsReceiptId, `agent-task:${task.id}:${step.order}`),
      verify: (result) => {
        const gr = result as { id?: string; status?: string };
        if (!gr?.id || gr.status !== 'POSTED') throw new Error('Posting the goods receipt returned an unexpected result');
      },
      describe: (result) => {
        const number = (result as { grNumber?: string }).grNumber;
        return number ? `✅ Goods receipt *${number}* posted: its goods are now in stock.` : '✅ Goods receipt posted: its goods are now in stock.';
      },
    });
  }

  private async draftReceivePo(
    ctx: AgentToolContext,
    input: Record<string, unknown>,
  ): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) {
      throw new Error('Goods receipt drafting is only available in a chat conversation');
    }

    const po = await this.resolvePo(ctx.user, input);
    if ('clarify' in po) return po;

    if (po.status !== 'CONFIRMED') {
      const mayConfirm = ['purchase_order:approve', 'purchase_order:create'].every((right) => !ToolRegistry.missingPermission(ctx.user, { requiredPermission: right }));
      return {
        clarify:
          po.status === 'DRAFT'
            ? `${po.poNumber} is still a draft, so goods cannot be received against it yet: it has to be confirmed first${mayConfirm ? '' : ', by somebody who may confirm purchase orders'}. Tell the person, and offer ${mayConfirm ? 'to confirm it now (confirm_purchase_order), or ' : ''}to receive the goods now without the order (create_goods_receipt with supplier ${po.supplier} and the same items).`
            : `${po.poNumber} is ${String(po.status).toLowerCase()}, so nothing can be received against it. Tell the person.`,
      };
    }

    // By line: an order can name one product on two lines, at two prices.
    const left = leftOnLines(po);
    if (!left.some((remaining) => remaining > 0)) {
      return { clarify: `PO ${po.poNumber} is already fully received — nothing left to receive. Tell the user.` };
    }

    const grDate = documentDate(input.gr_date, 'The receipt date');
    const location = await this.resolveStorageLocation(ctx.user, po.shopId, input.storage_location);
    if ('clarify' in location) return location;

    const lines: ResolvedLine[] = [];
    const undated: string[] = [];
    for (const [index, item] of po.items.entries()) {
      if (left[index] <= 0) continue;
      let uom = 'NOS';
      try {
        const product = (await this.products.get(ctx.user, item.productId)) as unknown as ProductRow;
        if (product?.uom) uom = product.uom;
        if (product?.expiryTracking === 'MANDATORY') undated.push(product.description ?? 'a product');
      } catch {
        // keep default
      }
      lines.push({
        productId: item.productId,
        label: `${item.product?.description ?? 'product'}${item.product?.productCode ? ` (${item.product.productCode})` : ''}`,
        quantity: left[index],
        purchaseRate: receiptRate(po, index),
        uom,
      });
    }
    // Never a made-up date: it would be stock that expires the day it came.
    if (undated.length) return { clarify: `${[...new Set(undated)].join(', ')} cannot be received without an expiry date. Ask the person for it, then receive each product with create_goods_receipt (purchase_order_id, quantities, expiry_date).` };

    const total = lines.reduce((sum, line) => sum + line.quantity * line.purchaseRate, 0);
    const shopName = await this.shopName(ctx.user, po.shopId);
    const payload = {
      shopId: po.shopId,
      grDate,
      supplierName: po.supplier,
      purchaseOrderId: po.id,
      ...(typeof input.remarks === 'string' && input.remarks.trim()
        ? { remarks: input.remarks.trim() }
        : { remarks: `Full receipt against ${po.poNumber} (via WhatsApp assistant)` }),
      items: lines.map((line) => ({
        productId: line.productId,
        quantity: line.quantity,
        uom: line.uom,
        purchaseRate: line.purchaseRate,
        storageLocationId: location.id,
      })),
    };

    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: RECEIVE_PO,
      payload,
      summary: this.buildSummary({
        supplierName: `${po.supplier} — receiving *${po.poNumber}* in full`,
        shopName,
        locationLabel: location.code ?? location.name ?? location.id,
        grDate,
        order: po,
        lines,
        total,
        remarks: payload.remarks,
      }),
      steps: [CREATE_GR],
    });

    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created. The user must reply "approve" to create the goods receipt, "cancel" to discard, or describe changes.',
    };
  }

  /**
   * Drafts a goods receipt against a purchase order from the WhatsApp receive form. The order is read again now, as this person:
   * it must still be confirmed, and no product may take more than is left of it on all its lines together, as the receipt itself
   * is checked. Lines the person gave no quantity for are not received. A line's expiry starts at the receipt date unless one was
   * given (posting needs one on every line, as the Goods receipts page and the bill flow also do). The receipt is created as a
   * DRAFT on approval; posting is a separate approval.
   */
  async draftReceiptFromForm(
    ctx: AgentToolContext,
    input: { po_id: string; storage_location_id: string; lines: Array<{ productId: string; rate?: number; quantity: number; batchNumber?: string; expiryDate?: string }>; supplier_ref?: string; remarks?: string; full: boolean },
  ): Promise<{ task_number: number; summary: string } | { clarify: string }> {
    if (!ctx.conversationId || !ctx.companyId) throw new Error('Goods receipt drafting is only available in a chat conversation');
    const po = (await this.purchaseOrders.get(ctx.user, input.po_id)) as unknown as PoDetail;
    if (!po?.id) throw new Error('Purchase order could not be resolved');
    if (po.status !== 'CONFIRMED') return { clarify: `Purchase order ${po.poNumber} is ${po.status}: only confirmed orders can be received.` };

    const leftByLine = leftOnLines(po);

    const grDate = businessToday();
    const lines: ResolvedLine[] = [];
    for (const want of input.lines) {
      // Of two lines with one product the one at the price of the form's line, which is the price on the order.
      const atPrice = po.items.findIndex((i) => i.productId === want.productId && Number(i.rate) === want.rate);
      const at = atPrice >= 0 ? atPrice : po.items.findIndex((i) => i.productId === want.productId);
      const item = po.items[at];
      if (!item) return { clarify: `A product is not on purchase order ${po.poNumber} any more.` };
      const left = sumOf(leftByLine.filter((_, index) => po.items[index].productId === want.productId));
      const wanted = sumOf(input.lines.filter((l) => l.productId === want.productId).map((l) => l.quantity));
      if (wanted > left + 0.00005) {
        return { clarify: `${item.product?.description ?? 'A product'}: only ${left} left on ${po.poNumber}, not ${wanted}. The order changed since the form was opened.` };
      }
      let uom = 'NOS';
      try {
        const product = (await this.products.get(ctx.user, want.productId)) as unknown as ProductRow;
        if (product?.uom) uom = product.uom;
      } catch {
        // keep default
      }
      lines.push({
        productId: want.productId,
        label: `${item.product?.description ?? 'product'}${item.product?.productCode ? ` (${item.product.productCode})` : ''}`,
        quantity: want.quantity,
        purchaseRate: receiptRate(po, at),
        uom,
        ...(want.batchNumber ? { batchNumber: want.batchNumber } : {}),
        ...(want.expiryDate ? { expiryDate: want.expiryDate } : {}),
      });
    }
    if (lines.length === 0) return { clarify: 'Nothing was given to receive.' };

    const location = await this.storageLocations.list(ctx.user, { shop_id: po.shopId }) as unknown as StorageLocationRow[];
    const chosen = location.find((l) => l.id === input.storage_location_id && l.isActive !== false);
    if (!chosen) return { clarify: 'That storage location is not an active one of this order’s warehouse.' };

    const payload = {
      shopId: po.shopId,
      grDate,
      supplierName: po.supplier,
      purchaseOrderId: po.id,
      receiptType: input.full ? 'FULL' : 'PARTIAL',
      ...(input.supplier_ref ? { supplierRef: input.supplier_ref } : {}),
      remarks: input.remarks?.trim() || `${input.full ? 'Full' : 'Partial'} receipt against ${po.poNumber} (via WhatsApp)`,
      items: lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        uom: l.uom,
        purchaseRate: l.purchaseRate,
        storageLocationId: chosen.id,
        ...(l.batchNumber ? { batchNumber: l.batchNumber } : {}),
        ...(l.expiryDate ? { expiryDate: l.expiryDate } : {}),
      })),
    };
    const total = lines.reduce((sum, l) => sum + l.quantity * l.purchaseRate, 0);
    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: RECEIVE_PO,
      payload,
      summary: this.buildSummary({
        supplierName: `${po.supplier}: ${input.full ? 'all of' : 'part of'} *${po.poNumber}*`,
        shopName: await this.shopName(ctx.user, po.shopId),
        locationLabel: chosen.code ?? chosen.name ?? chosen.id,
        grDate,
        order: po,
        lines,
        total,
        remarks: payload.remarks,
      }),
      steps: [CREATE_GR],
    });
    return { task_number: task.taskNumber, summary: task.summary ?? '' };
  }

  /** Drafts posting a receipt that is still a draft. The receipt is read as this person; one already posted is said, not posted again. */
  async draftPostGoodsReceipt(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) throw new Error('Goods receipt posting is only available in a chat conversation');
    const gr = await this.resolveGr(ctx.user, input);
    if ('clarify' in gr) return gr;
    if (gr.status !== 'DRAFT') return { clarify: `Goods receipt ${gr.grNumber} is already ${String(gr.status).toLowerCase()}: nothing to post.` };
    const items = gr.items ?? [];
    if (items.length === 0) return { clarify: `Goods receipt ${gr.grNumber} has no lines to post.` };

    const lines = items.map((i) => `- ${[Number(i.quantity), i.uom].filter(Boolean).join(' ')} × ${i.product?.description ?? 'product'}${i.batchNumber ? ` (batch ${i.batchNumber})` : ''}`);
    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: POST_GR,
      payload: { goodsReceiptId: gr.id, grNumber: gr.grNumber },
      summary: [
        `📦 *Post goods receipt ${gr.grNumber}*`,
        `Supplier: ${gr.supplierName ?? '—'}`,
        `Warehouse: ${gr.shop?.shopName ?? '—'}`,
        ...lines,
        '',
        'Posting puts these goods into stock now. Reply *approve* to post it, or *cancel* to leave it as a draft.',
      ].join('\n'),
      steps: [POST_GR],
    });
    return { task_number: task.taskNumber, status: task.status, summary: task.summary, note: 'Draft created. The user must reply "approve" to post the receipt, or "cancel".' };
  }

  private async resolveGr(user: RequestUser, input: Record<string, unknown>): Promise<GrDetail | { clarify: string }> {
    if (typeof input.gr_id === 'string' && input.gr_id.trim()) {
      const gr = (await this.goodsReceipts.get(user, input.gr_id.trim())) as unknown as GrDetail;
      if (!gr?.id) throw new Error('Goods receipt could not be resolved');
      return gr;
    }
    const query = String(input.gr_number ?? '').trim();
    if (!query) throw new ToolRefusal('gr_number or gr_id is required');
    const found = (await this.goodsReceipts.list(user, { search: query, limit: 10 } as never)) as { data?: Array<{ id: string; grNumber?: string }> };
    const rows = found.data ?? [];
    const match = rows.find((r) => r.grNumber?.toLowerCase() === query.toLowerCase()) ?? (rows.length === 1 ? rows[0] : undefined);
    if (!match) return { clarify: rows.length > 1 ? `Several goods receipts match "${query}". Ask the user which one.` : `No goods receipt matches "${query}". Ask the user for the exact number.` };
    return (await this.goodsReceipts.get(user, match.id)) as unknown as GrDetail;
  }

  private async resolvePo(
    user: RequestUser,
    input: Record<string, unknown>,
  ): Promise<PoDetail | { clarify: string; candidates?: unknown[] }> {
    if (typeof input.po_id === 'string' && input.po_id.trim()) {
      const po = (await this.purchaseOrders.get(user, input.po_id.trim())) as unknown as PoDetail;
      if (!po?.id) throw new Error('Purchase order could not be resolved');
      return po;
    }
    const query = String(input.po_number ?? '').trim();
    if (!query) throw new ToolRefusal('po_number or po_id is required');
    const found = await this.purchaseOrders.list(user, { search: query, take: 10 } as never);
    const rows = (found as { data?: Array<{ id: string; poNumber?: string }> }).data ?? [];
    const match = rows.find((row) => row.poNumber?.toLowerCase() === query.toLowerCase()) ?? (rows.length === 1 ? rows[0] : undefined);
    if (!match) {
      if (rows.length > 1) {
        return {
          clarify: `Multiple purchase orders match "${query}". Ask the user which one they mean.`,
          candidates: rows.map((row) => ({ id: row.id, poNumber: row.poNumber })),
        };
      }
      return { clarify: `No purchase order matches "${query}". Ask the user for the exact PO number.` };
    }
    return (await this.purchaseOrders.get(user, match.id)) as unknown as PoDetail;
  }

  private async draftGoodsReceipt(
    ctx: AgentToolContext,
    input: Record<string, unknown>,
  ): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) {
      throw new Error('Goods receipt drafting is only available in a chat conversation');
    }
    const said = String(input.supplier_name ?? '').trim();
    if (!said) throw new ToolRefusal('The supplier is missing. Ask the person who the goods came from.');
    const party = await this.parties.supplier(ctx.user, said);
    if (party && 'clarify' in party) return party;
    const supplierName = party?.supplierName ?? said;

    const shopId = this.resolveShopId(ctx.user, input.shop_id);
    const grDate = documentDate(input.gr_date, 'The receipt date');

    const location = await this.resolveStorageLocation(ctx.user, shopId, input.storage_location);
    if ('clarify' in location) return location; // model asks the user to disambiguate

    const rawItems = Array.isArray(input.items) ? (input.items as DraftLineInput[]) : [];
    if (rawItems.length === 0) throw new ToolRefusal('At least one item is required');

    const named = typeof input.purchase_order_id === 'string' ? input.purchase_order_id.trim() : '';
    // The number of the order is often given in place of its id.
    const order = named ? await this.resolvePo(ctx.user, UUID.test(named) ? { po_id: named } : { po_number: named }) : null;
    if (order && 'clarify' in order) return order;
    const read = readLines(await this.finder.open(ctx.user, { shopId }), rawItems).map((line) => inOrderedBoxes(saidWithoutGst(line, order), order));
    const stuck = notUsable(read);
    if (stuck) return stuck;
    // Received against an order, a line has to be one of the order's: it is asked about, not kept open.
    if (order && !allFound(read)) return askAll(read);
    // A date that cannot be read is said at once; one that is missing is asked about on the draft.
    const expiries = read.map((l) => this.resolveExpiryDate(l.raw.expiry_date));
    const undated = read.some((l, i) => !isNotFound(l.found) && l.found.expiryTracking === 'MANDATORY' && !expiries[i]);
    const settled = allFound(read) && !undated ? settleLines(read, { field: 'purchase_rate', own: (p) => orderCost(order, p.id) ?? p.purchasePrice }) : null;
    if (!settled) {
      if (order) return { clarify: undated ? 'A product here cannot be received without its expiry date. Ask the person for it.' : "Ask the person for the quantity and price in each product's own unit." };
      return this.typed.draftOpen(ctx, 'goods_receipt', { lines: toTyped(read, 'purchase_rate'), party: supplierName, date: grDate, shopId, remarks: typeof input.remarks === 'string' ? input.remarks : undefined });
    }
    const lines: ResolvedLine[] = settled.map((l, i) => {
      const batchNumber = typeof l.raw.batch_number === 'string' && l.raw.batch_number.trim() ? l.raw.batch_number.trim() : undefined;
      return { productId: l.found.id, label: l.label, quantity: l.quantity, uom: l.uom ?? l.stock.unit, shown: l.shown, purchaseRate: l.rate, ...(batchNumber ? { batchNumber } : {}), ...(expiries[i] ? { expiryDate: expiries[i] } : {}) };
    });

    const total = lines.reduce((sum, line) => sum + line.quantity * line.purchaseRate, 0);
    const shopName = await this.shopName(ctx.user, shopId);
    const payload = {
      shopId,
      grDate,
      supplierName,
      ...(order ? { purchaseOrderId: order.id } : {}),
      ...(typeof input.remarks === 'string' && input.remarks.trim()
        ? { remarks: input.remarks.trim() }
        : {}),
      items: lines.map((line) => ({
        productId: line.productId,
        quantity: line.quantity,
        uom: line.uom,
        purchaseRate: line.purchaseRate,
        storageLocationId: location.id,
        ...(line.batchNumber ? { batchNumber: line.batchNumber } : {}),
        ...(line.expiryDate ? { expiryDate: line.expiryDate } : {}),
      })),
    };

    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: CREATE_GR,
      payload,
      summary: this.buildSummary({
        supplierName: nameAndSaid(supplierName, said),
        shopName,
        locationLabel: location.code ?? location.name ?? location.id,
        grDate,
        order,
        lines,
        total,
        remarks: payload.remarks,
      }),
      steps: [CREATE_GR],
    });

    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created. The user must reply "approve" to create the goods receipt, "cancel" to discard, or describe changes.',
    };
  }

  private buildSummary(draft: {
    supplierName: string;
    shopName: string;
    locationLabel: string;
    grDate: string;
    /** The purchase order it is for, if any. */
    order: PoDetail | null;
    lines: ResolvedLine[];
    total: number;
    remarks?: string;
  }): string {
    const lines = draft.lines.map(
      (l) =>
        `- ${l.shown ?? `${l.quantity} ${l.uom}`} × ${l.label} @ ${money(l.purchaseRate)} = ${money(l.quantity * l.purchaseRate)}${l.batchNumber ? ` (batch ${l.batchNumber})` : ''}${l.expiryDate ? ` (expires ${l.expiryDate})` : ''}`,
    );
    return [
      `📦 *Goods receipt draft*`,
      `Supplier: ${draft.supplierName}`,
      `Warehouse: ${draft.shopName}`,
      `Storage location: ${draft.locationLabel}`,
      `Date: ${draft.grDate}`,
      ...(draft.order ? ['Linked to a purchase order (quantities will be validated against it).'] : []),
      ...lines,
      `Total: ${money(draft.total)}`,
      ...(draft.order && receivedWithoutGst(draft.order) ? ['The prices on the order include GST. Stock is valued without it.'] : []),
      ...(draft.remarks ? [`Remarks: ${draft.remarks}`] : []),
      '',
      'Reply *approve* to create this goods receipt (as an ERP draft — stock moves only when it is posted), *cancel* to discard, or tell me what to change.',
    ].join('\n');
  }

  private async resolveStorageLocation(
    user: RequestUser,
    shopId: string,
    requested: unknown,
  ): Promise<StorageLocationRow | { clarify: string; candidates?: unknown[] }> {
    const rows = (await this.storageLocations.list(user, {
      shop_id: shopId,
    })) as unknown as StorageLocationRow[];
    const active = rows.filter((row) => row.isActive !== false);
    if (active.length === 0) {
      return {
        clarify:
          'This warehouse has no active storage locations. Ask the user to create one under Storage Locations in the ERP first.',
      };
    }

    const query = typeof requested === 'string' ? requested.trim() : '';
    if (query) {
      const matches = active.filter(
        (row) =>
          row.code?.toLowerCase() === query.toLowerCase() ||
          row.name?.toLowerCase() === query.toLowerCase(),
      );
      if (matches.length === 1) return matches[0];
      return {
        clarify: `No single storage location matches "${query}". Ask the user which one they mean.`,
        candidates: active.map((row) => ({ id: row.id, code: row.code, name: row.name })),
      };
    }

    if (active.length === 1) return active[0];
    return {
      clarify: 'Multiple storage locations exist for this warehouse. Ask the user which one to receive into.',
      candidates: active.map((row) => ({ id: row.id, code: row.code, name: row.name })),
    };
  }

  private resolveShopId(user: RequestUser, requested: unknown): string {
    const shopId =
      (typeof requested === 'string' && requested.trim()) || user.shopId || accessibleShopIds(user)[0];
    if (!shopId) throw new ToolRefusal('No warehouse/shop is accessible for this account');
    return shopId;
  }

  private resolveExpiryDate(requested: unknown): string | undefined {
    if (typeof requested !== 'string' || !requested.trim()) return undefined;
    const date = saidExpiry(requested);
    if (!date) throw new ToolRefusal(`The expiry date "${requested.slice(0, 40)}" is not a date. Write it as YYYY-MM-DD.`);
    return date;
  }

  private async shopName(user: RequestUser, shopId: string): Promise<string> {
    try {
      const result = await this.shops.list(user, {} as never);
      const rows = (result as { data?: Array<{ id: string; shopName?: string; name?: string }> }).data ?? [];
      const shop = rows.find((row) => row.id === shopId);
      return shop?.shopName ?? shop?.name ?? shopId;
    } catch {
      return shopId;
    }
  }
}
