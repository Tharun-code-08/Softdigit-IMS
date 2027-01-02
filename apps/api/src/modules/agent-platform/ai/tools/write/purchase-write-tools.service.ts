import { ConflictException, Injectable, OnModuleInit } from '@nestjs/common';
import { PurchaseOrderStatus } from '@prisma/client';
import { leftToOrder } from '@/common/purchasing/on-the-way';
import { RECORD_CHANGED } from '@/common/utils/record-version';
import type { RequestUser } from '@/common/types/request-user';
import { PurchaseOrdersService } from '@/modules/purchase-orders/purchase-orders.service';
import { ShopsService } from '@/modules/shops/shops.service';
import { AgentTaskService } from '../../../tasks/agent-task.service';
import { PreCommitTaskStepError, TaskExecutorService } from '../../../tasks/task-executor.service';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { SubscriptionService } from '@/modules/billing/subscription.service';
import { ReportsService } from '@/modules/reports/reports.service';
import { ToolRefusal } from '../tool-refusal';
import { isNotFound, ProductFinderService } from '../product-finder.service';
import { PartyFinderService, nameAndSaid } from '../party-finder.service';
import { looksLikeShopId } from '../shop-ref';
import { allFound, notUsable, readLines, settleLines, toTyped, type SettledLine } from '../order-lines';
import { TypedReadingService } from '../../../reading/typed-reading.service';
import { documentDate } from '../said-values';
import { DocumentFinderService, type FoundDocument } from '../../../menu/document-finder.service';
import { numberRank } from '../../../menu/document-request';
import { numberIn } from '../read/record-finder.service';

const CREATE_PO = 'purchase.create_po';
const CONFIRM_PO = 'purchase.confirm_po';
/** Orders with the same number that are asked about by name. */
const MOST_ASKED = 5;
/** What a model writes when it has no supplier: "To be specified", "TBD", "unknown", "?". */
const PLACEHOLDER_SUPPLIER = /^(?:to be (?:specified|decided|confirmed|determined|announced|provided|selected)\b.*|(?:please|kindly) (?:specify|provide|tell|confirm|choose)\b.*|tbd|tba|unknown|unspecified|not (?:specified|given|known|provided|decided|yet)\b.*|n\/?a|none|nil|any|any supplier|the supplier|supplier|[?\-–—.…]+)$/i;
/** A purchase order drafted from low stock has at most this many lines (the most urgent first). */
const MAX_LOW_STOCK_LINES = 30;
/** Of what is on order already the draft names at most this many products. */
const MAX_ON_ORDER_NAMED = 10;

type DraftLineInput = {
  product_id?: unknown;
  product_query?: unknown;
  quantity?: unknown;
  rate?: unknown;
};

type PoResult = { id?: string; poNumber?: string; totalValue?: unknown };

/** What a draft of a confirmation holds: the order, and as of when it was shown. */
type ConfirmPayload = { purchaseOrderId: string; poNumber: string; shopId: string; seenAt: string; requires: string[] };

function money(value: unknown): string {
  const num = Number(value ?? 0);
  return `₹${Number.isFinite(num) ? num.toLocaleString('en-IN') : String(value)}`;
}

/** An order's total in its own currency. */
const totalOf = (value: unknown, currency: string | null | undefined): string => (!currency || currency === 'INR' ? money(value) : money(value).replace('₹', `${currency} `));

/**
 * Phase 3 write tools for the purchase domain. The tool NEVER creates the PO:
 * it validates + resolves the request into a service-layer payload, stores it
 * as an AgentTask draft, and the user's explicit "approve" executes it through
 * PurchaseOrdersService with an idempotency key (same guards as the REST API,
 * including subscription gate, shop scope, and AuditLog).
 */
@Injectable()
export class PurchaseWriteToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly shops: ShopsService,
    private readonly purchaseOrders: PurchaseOrdersService,
    private readonly subscriptions: SubscriptionService,
    private readonly reports: ReportsService,
    private readonly finder: ProductFinderService,
    private readonly typed: TypedReadingService,
    private readonly parties: PartyFinderService,
    private readonly documents: DocumentFinderService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'create_purchase_order',
      id: CREATE_PO,
      description:
        'Draft a purchase order for the user to approve. This does NOT create the PO — it creates a pending draft; ' +
        'the user must reply "approve" before anything is created. Each item is a product_query (the name or code as the person wrote it: the app finds the product, so never look it up first; ' +
        'product_id only when you already have it) plus quantity. rate (unit price) is optional and defaults to the ' +
        "product's purchase price. To order everything that is below its minimum level, set from_low_stock to true " +
        '(with shop_id when a store is named) and leave items out: the app works out each quantity, without what is on order ' +
        'already, so do not look up low stock or prices first. The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          supplier: { type: 'string', description: 'The supplier name exactly as the person wrote it (never look it up; never a placeholder: if they gave none, ask)' },
          shop_id: { type: 'string', description: 'Only when the person names a store (its name or id). Leave it out otherwise: the person\'s own store is used, so never ask which warehouse.' },
          from_low_stock: { type: 'boolean', description: 'Order every product below its minimum level in the shop, in the quantity the app suggests less what is on order already. Items may be left out.' },
          po_date: { type: 'string', description: 'PO date YYYY-MM-DD (defaults to today; must not be in the future)' },
          remarks: { type: 'string' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                product_id: { type: 'string' },
                product_query: { type: 'string', description: 'Product name or code, used when product_id is unknown' },
                quantity: { type: 'number', exclusiveMinimum: 0, description: 'The number the person said. If they gave no number, do not call this tool and never use 1 or any default: ask how many.' },
                unit: { type: 'string', description: 'The unit written next to the quantity (kg, g, box, pkt, pcs, கிலோ...). Copy it as written and never convert it; leave it out when the person gave none' },
                rate: { type: 'number', minimum: 0, description: 'Unit price in ₹' },
              },
              required: ['quantity'],
            },
          },
        },
        required: ['supplier'],
      },
      requiredPermission: 'purchase_order:create',
      featureFlag: 'purchase',
      requiredModule: 'purchase-orders',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftPurchaseOrder(ctx, input),
    });

    this.registry.register({
      name: 'confirm_purchase_order',
      id: CONFIRM_PO,
      description:
        'Draft the confirmation of a purchase order that is still a DRAFT, for the user to approve. This does NOT confirm it: the user must approve. ' +
        'Confirming makes the order firm, and goods can then be received against it; nothing is sent to the supplier. ' +
        'Only when the person asks to confirm an order, never for a question about one (open_record). Give po_number as the person wrote it; never look the order up first. One order at a time. ' +
        'The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          po_number: { type: 'string', description: 'The number of the purchase order as the person wrote it, e.g. "12" or PO-00012' },
          po_id: { type: 'string', description: 'Purchase order id, if known' },
        },
        required: [],
      },
      requiredPermission: 'purchase_order:approve',
      featureFlag: 'purchase',
      requiredModule: 'purchase-orders',
      version: 1,
      confirmationRequired: true,
      phoneConfirm: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftConfirmation(ctx, input),
    });

    this.executor.registerRunner({
      name: CREATE_PO,
      run: async (user, payload, task, step) => {
        await this.subscriptions.assertTrialDocumentCap(user.companyId, 'purchase_orders');
        return this.purchaseOrders.create(user, {
          ...(payload as never as Parameters<PurchaseOrdersService['create']>[1]),
          // Deterministic per step: a re-run after a transient failure returns
          // the already-created PO instead of creating a duplicate.
          idempotencyKey: `agent-task:${task.id}:${step.order}`,
        });
      },
      verify: (result) => {
        const po = result as PoResult;
        if (!po?.id || !po?.poNumber) {
          throw new Error('PO creation returned an unexpected result shape');
        }
      },
      describe: (result) => {
        const po = result as PoResult;
        return `✅ Purchase order *${po.poNumber}* created (total ${money(po.totalValue)}).`;
      },
    });

    this.executor.registerRunner({
      name: CONFIRM_PO,
      run: async (user, payload, task, step) => {
        const { purchaseOrderId, seenAt } = payload as ConfirmPayload;
        try {
          return await this.purchaseOrders.confirm(user, purchaseOrderId, `agent-task:${task.id}:${step.order}`, new Date(seenAt));
        } catch (err) {
          // Refused before anything was written. Any other conflict says itself what is wrong.
          if (err instanceof ConflictException && (err.getResponse() as { code?: string }).code === RECORD_CHANGED) throw new PreCommitTaskStepError('This order was changed after I drafted this. Ask again.');
          throw err;
        }
      },
      verify: (result) => {
        const po = result as { id?: string; status?: string };
        if (!po?.id || po.status !== PurchaseOrderStatus.CONFIRMED) throw new Error('Confirming the purchase order returned an unexpected result');
      },
      describe: (result) => `✅ Purchase order *${(result as PoResult).poNumber}* confirmed. Goods can be received against it now.`,
    });
  }

  /**
   * The draft of confirming a purchase order that was saved as a draft. It keeps the version of the order that the person is shown:
   * the approval confirms that one, or nothing.
   */
  private async draftConfirmation(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) throw new Error('Confirming a purchase order is only available in a chat conversation');
    // As the button on the order's page, which wants both rights.
    const missing = ToolRegistry.missingPermission(ctx.user, { requiredPermission: 'purchase_order:create' });
    if (missing) throw new ToolRefusal(`Confirming a purchase order also needs the ${missing} permission, which this person does not have.`);
    const found = await this.orderMeant(ctx.user, input);
    if ('clarify' in found) return found;

    const po = await this.purchaseOrders.get(ctx.user, found.id);
    if (po.status !== PurchaseOrderStatus.DRAFT) {
      return { clarify: `${po.poNumber} is ${po.status === PurchaseOrderStatus.CONFIRMED ? 'confirmed already' : po.status.toLowerCase()}: only a draft can be confirmed. Tell the person that.` };
    }
    if (po.items.length === 0) return { clarify: `${po.poNumber} has no lines to confirm. Tell the person that.` };

    const shopName = po.shop?.shopName ?? (await this.shopName(ctx.user, po.shopId));
    const payload: ConfirmPayload = { purchaseOrderId: po.id, poNumber: po.poNumber, shopId: po.shopId, seenAt: String(po.updatedAt), requires: ['purchase_order:create'] };
    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: CONFIRM_PO,
      payload,
      summary: [
        `✔️ *Confirm purchase order ${po.poNumber}*`,
        `Supplier: ${po.oneTimeSupplierName ?? po.supplier}`,
        `Date: ${String(po.poDate).slice(0, 10)}`,
        `Shop: ${shopName}`,
        `Lines: ${po.items.length}`,
        `Total: ${totalOf(po.totalValue, po.currency)}`,
        '',
        'Confirming makes it firm, and goods can be received against it. Nothing is sent to the supplier.',
        'Reply *approve* to confirm it, or *cancel* to leave it as a draft.',
      ].join('\n'),
      steps: [CONFIRM_PO],
    });
    return { task_number: task.taskNumber, status: task.status, summary: task.summary, note: 'Draft created. The user must approve it to confirm the order, or cancel it.' };
  }

  /** The order a person names, in the shops they may act in. */
  private async orderMeant(user: RequestUser, input: Record<string, unknown>): Promise<{ id: string } | { clarify: string; candidates?: Array<{ po_id: string; number: string }> }> {
    const id = typeof input.po_id === 'string' ? input.po_id.trim() : '';
    if (looksLikeShopId(id)) return (await this.documents.byId(user, 'purchase-order', id)) ?? { clarify: 'I cannot open that purchase order. Ask the person for its number.' };
    const asked = numberIn(String(input.po_number ?? '').trim() || id);
    if (!asked) throw new ToolRefusal('po_number is required: ask the person which purchase order to confirm');
    const { items } = await this.documents.find(user, { kind: 'purchase-order', number: asked, latest: false, outstanding: false });
    const fitting = items.filter((order) => numberRank(order.number, asked) < 2);
    // Two shops can have the same number: then the one that can be confirmed is meant.
    const drafts = fitting.filter((order) => order.status === PurchaseOrderStatus.DRAFT);
    const [only] = drafts.length === 1 ? drafts : fitting.length === 1 ? fitting : [];
    if (only) return { id: only.id };
    const near = drafts.length ? drafts : fitting.length ? fitting : items;
    if (!near.length) return { clarify: `No purchase order has the number "${asked}". Ask the person for the exact number.` };
    const named = ({ number, party, shop, date }: FoundDocument) => `${number}${party ? ` of ${party}` : ''} (${[shop, date?.toISOString().slice(0, 10)].filter(Boolean).join(', ')})`;
    return {
      clarify: `${fitting.length ? 'Several purchase orders have that number' : `No purchase order has the number "${asked}". Close to it`}: ${near.slice(0, MOST_ASKED).map(named).join(' or ')}. Ask the person which one they mean, showing these, and then give its po_id.`,
      candidates: near.slice(0, MOST_ASKED).map((order) => ({ po_id: order.id, number: order.number })),
    };
  }

  private async draftPurchaseOrder(
    ctx: AgentToolContext,
    input: Record<string, unknown>,
  ): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) {
      throw new Error('Purchase drafting is only available in a chat conversation');
    }
    const said = String(input.supplier ?? '').trim();
    if (!said) throw new ToolRefusal('supplier is required: ask the person which supplier to order from');
    // A placeholder is not a supplier: the draft would carry a name nobody gave, and the person would approve it.
    if (PLACEHOLDER_SUPPLIER.test(said)) throw new ToolRefusal('The supplier is not known yet. Ask the person which supplier to order from; never use a placeholder.');

    // A supplier on file under a slightly different name is that supplier, not a new one.
    const party = await this.parties.supplier(ctx.user, said);
    if (party && 'clarify' in party) return party;
    const supplier = party?.supplierName ?? said;

    const shopId = this.resolveShopId(ctx.user, input.shop_id);
    const poDate = documentDate(input.po_date, 'The order date');
    const rawItems = Array.isArray(input.items) ? [...(input.items as DraftLineInput[])] : [];
    const finder = await this.finder.open(ctx.user, { shopId });
    let onOrder: string | null = null;
    if (input.from_low_stock === true) {
      const missing = ToolRegistry.missingPermission(ctx.user, { requiredPermission: 'report:view' });
      if (missing) throw new ToolRefusal(`Ordering from low stock needs the ${missing} permission, which this person does not have. Ask for the products and quantities instead.`);
      const given = readLines(finder, rawItems).flatMap(({ found }) => (isNotFound(found) ? [] : [found.id]));
      const low = await this.lowStockLines(ctx.user, shopId, given);
      if (low.lines.length === 0 && rawItems.length === 0) {
        if (low.onOrder) return { clarify: `Everything below its minimum level in this store is on order already, so there is nothing more to order. ${low.onOrder} Tell the person that.` };
        return { clarify: 'Nothing in this store is below its minimum level, so there is nothing to order. Tell the person that.' };
      }
      rawItems.push(...low.lines);
      onOrder = low.onOrder;
    }
    if (rawItems.length === 0) throw new ToolRefusal('At least one item is required (or set from_low_stock)');

    const read = readLines(finder, rawItems);
    const stuck = notUsable(read);
    if (stuck) return stuck;
    const lines = allFound(read) ? settleLines(read, { field: 'rate', own: (p) => p.purchasePrice }) : null;
    if (!lines) {
      const open = await this.typed.draftOpen(ctx, 'purchase_order', { lines: toTyped(read, 'rate'), party: supplier, date: poDate, shopId, remarks: typeof input.remarks === 'string' ? input.remarks : undefined });
      // A list draft is written from its lines alone: here the person hears it in the reply.
      return onOrder ? { ...(open as object), tell_the_person: onOrder } : open;
    }

    const total = lines.reduce((sum, line) => sum + line.quantity * line.rate, 0);
    const shopName = await this.shopName(ctx.user, shopId);
    const payload = {
      shopId,
      poDate,
      supplier,
      ...(typeof input.remarks === 'string' && input.remarks.trim()
        ? { remarks: input.remarks.trim() }
        : {}),
      items: lines.map(({ found, quantity, rate, uom }) => ({ productId: found.id, orderQty: quantity, rate, ...(uom ? { uom } : {}) })),
    };

    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: CREATE_PO,
      payload,
      summary: this.buildSummary({ supplier: nameAndSaid(supplier, said), shopName, poDate, lines, total, onOrder, remarks: payload.remarks }),
      steps: [CREATE_PO],
    });

    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created. The user must reply "approve" to create the PO, "cancel" to discard, or describe changes.',
    };
  }

  private buildSummary(draft: {
    supplier: string;
    shopName: string;
    poDate: string;
    lines: SettledLine[];
    total: number;
    /** What is on order already, when the lines were worked out from low stock. */
    onOrder: string | null;
    remarks?: string;
  }): string {
    const lines = draft.lines.map(
      (l) => `- ${l.shown} × ${l.label} @ ${money(l.rate)} = ${money(l.quantity * l.rate)}`,
    );
    return [
      `📝 *Purchase order draft*`,
      `Supplier: ${draft.supplier}`,
      `Warehouse: ${draft.shopName}`,
      `Date: ${draft.poDate}`,
      ...lines,
      `Total: ${money(draft.total)}`,
      ...(draft.onOrder ? [draft.onOrder] : []),
      ...(draft.remarks ? [`Remarks: ${draft.remarks}`] : []),
      '',
      'Reply *approve* to create this PO, *cancel* to discard, or tell me what to change.',
    ].join('\n');
  }

  /**
   * One line per product below its minimum level in the store, in the quantity the reorder report suggests (the same
   * figure the person sees in the app) less what is on order already, most urgent first. A product whose order covers the
   * suggestion is left out, and so is one of `given`: it has a line already. `onOrder` names what is on order.
   */
  private async lowStockLines(user: RequestUser, shopId: string, given: string[]): Promise<{ lines: DraftLineInput[]; onOrder: string | null }> {
    const advice = await this.reports.reorderIntelligence(user, { shop_id: shopId, sort_by: 'urgency', limit: 200, with_orders: true });
    const low = advice.items.filter((i) => i.suggestedOrderQty > 0 && i.currentStock < i.minStockLevel && !given.includes(i.productId));
    // "Draft" is the word for what the assistant prepares, so an order that is one is said as not confirmed.
    const ordered = low.flatMap(({ name, productCode, onOrder = 0, onDraftOrder = 0 }) =>
      onOrder > 0 ? [`${onOrder} × ${name} (${productCode})${onDraftOrder > 0 ? `, ${onDraftOrder} of it on an order that is not confirmed yet` : ''}`] : [],
    );
    const more = ordered.length - MAX_ON_ORDER_NAMED;
    return {
      lines: low.map((i) => ({ product_id: i.productId, quantity: leftToOrder(i) })).filter((line) => line.quantity > 0).slice(0, MAX_LOW_STOCK_LINES),
      onOrder: ordered.length ? `On order already, and not ordered again: ${ordered.slice(0, MAX_ON_ORDER_NAMED).join('; ')}${more > 0 ? `; and ${more} more` : ''}.` : null,
    };
  }

  private resolveShopId(user: RequestUser, requested: unknown): string {
    const shopId =
      (typeof requested === 'string' && requested.trim()) || user.shopId || accessibleShopIds(user)[0];
    if (!shopId) throw new ToolRefusal('No warehouse/shop is accessible for this account');
    return shopId;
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
