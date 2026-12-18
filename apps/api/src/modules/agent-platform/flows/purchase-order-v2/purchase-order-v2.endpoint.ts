import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { companyPricesIncludeTax } from '@/common/gst/prices-include-tax';
import { DEFAULT_PO_PAYMENT_TERMS, poLineTaxPercent } from '@/common/pdf/po-document-defaults';
import { itemTaxFor, loadHsnRates } from '@/common/tax/item-tax';
import { ProductsService } from '@/modules/products/products.service';
import { PrismaService } from '@/prisma/prisma.service';
import { LinkService } from '../../link/link.service';
import { FlowEndpointService, FLOW_UNAVAILABLE_MESSAGE, type FlowEndpointHandler, type FlowEndpointResponse, type FlowRequest } from '../endpoint/flow-endpoint.service';
import { optionTitle } from '../flow-json-limits';
import { formInitData } from '../form-init';
import type { FlowOption } from '../flow-json-builders';
import { PurchaseOrderFormService } from '../purchase-order-form.service';
import { FlowSessionService } from '../flow-session.service';
import { itemsScreenId, itemsScreenNumber, MAX_ITEM_SCREENS, nextActions, pickTyped } from '../item-chain';
import {
  ITEMS_SCREEN,
  PURCHASE_ORDER_V2_FLOW_JSON,
  ORDER_SCREEN,
  OTHER_SUPPLIER_V2,
  PAYMENT_TERMS_OPTIONS,
  PURCHASE_ORDER_V2_FLOW,
  REVIEW_SCREEN,
  type ItemsScreenData,
  type OrderScreenData,
} from './purchase-order-v2.flow';
import { itemsSummary, MAX_LINES, readItemsStep, readOrderStep, reviewText, type FlowLine, type PoFlowContext } from './purchase-order-v2.state';

/** A product dropdown holds 200 options; the form lists at most this many, and typing a code or name finds the rest. */
const PRODUCT_OPTIONS = 199;
/** Products running below their minimum are listed first, the most short first, up to this many. */
const LOW_STOCK_FIRST = 60;
const today = () => new Date().toISOString().slice(0, 10);

const empty = (): PoFlowContext => ({ offered: { suppliers: [], warehouses: [], products: [] }, lines: [] });

/**
 * Serves the live purchase order form (the three screens in purchase-order-v2.flow.ts). The order is built here, in the
 * form's session, one step at a time: the phone sends only what was typed on the screen it is on, every id is checked against
 * what was offered, every product is read again for this person's company and the chosen warehouse, and the rate, GST and totals
 * are worked out here. Nothing is created: the finished order is a draft the person approves in the chat, as with every form.
 * It runs with system access (the endpoint has no signed-in person), so every read below names the company.
 */
@Injectable()
export class PurchaseOrderFlowEndpoint implements FlowEndpointHandler, OnModuleInit {
  readonly key = PURCHASE_ORDER_V2_FLOW;
  private readonly logger = new Logger(PurchaseOrderFlowEndpoint.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: FlowSessionService,
    private readonly form: PurchaseOrderFormService,
    private readonly links: LinkService,
    private readonly endpoint: FlowEndpointService,
    @Inject(ProductsService) private readonly products: ProductsService,
  ) {}

  onModuleInit(): void {
    this.endpoint.register(this);
  }

  async serves(flowToken: string): Promise<boolean> {
    const found = await this.sessions.peek(flowToken);
    return found.ok && found.session.flowKey === this.key;
  }

  async handle(request: FlowRequest): Promise<FlowEndpointResponse> {
    const found = await this.sessions.peek(request.flow_token);
    if (!found.ok || found.session.flowKey !== this.key) return unavailable();
    const { session } = found;
    const link = await this.prisma.userChannelLink.findUnique({ where: { id: session.userChannelLinkId } });
    const user = link ? await this.links.buildRequestUser(link) : null;
    if (!user?.companyId) return unavailable();
    // The permission and the module are checked on every screen, not only when the form was sent.
    if (!(await this.form.mayCreate(user))) return { data: { error_message: 'Your account may not create purchase orders.' } };

    const context = readContext(session.context);
    const data = request.data ?? {};
    if (request.action === 'INIT') return this.start(user, session.id);
    if (request.action === 'data_exchange' && data.step === 'order') return this.onOrder(user, session.id, context, data);
    if (request.action === 'data_exchange' && data.step === 'items') return this.onItems(user, session.id, context, data);
    return unavailable();
  }

  // ------------------------------------------------------------------ the screens

  private async start(user: RequestUser, sessionId: string): Promise<FlowEndpointResponse> {
    const lists = await this.form.loadLists(user);
    const suppliers = lists.suppliers.slice(0, 198);
    const warehouses = lists.warehouses.slice(0, 199);
    const warehouse = warehouses.find((w) => w.id === user.shopId) ?? (warehouses.length === 1 ? warehouses[0] : undefined);
    const context: PoFlowContext = { offered: { suppliers: suppliers.map((s) => s.id), warehouses: warehouses.map((w) => w.id), products: [] }, lines: [] };
    await this.save(sessionId, context);
    return shape(ORDER_SCREEN, orderData({ suppliers, warehouses }, { warehouse: warehouse?.id ?? '' }));
  }

  private async onOrder(user: RequestUser, sessionId: string, context: PoFlowContext, form: Record<string, unknown>): Promise<FlowEndpointResponse> {
    const read = readOrderStep(form, context.offered, today());
    if (!read.ok) {
      const lists = await this.form.loadLists(user);
      const typed = (k: string) => (typeof form[k] === 'string' ? (form[k] as string) : '');
      return shape(ORDER_SCREEN, orderData({ suppliers: lists.suppliers.filter((s) => context.offered.suppliers.includes(s.id)), warehouses: lists.warehouses.filter((w) => context.offered.warehouses.includes(w.id)) }, { supplier: typed('supplier'), supplierName: typed('supplier_name'), warehouse: typed('warehouse'), poDate: typed('po_date'), paymentTerms: typed('payment_terms'), remarks: typed('remarks') }), read.problem);
    }
    const next: PoFlowContext = { ...context, order: read.value, lines: [] };
    const { options: products, low } = await this.productList(user, read.value.warehouseId);
    next.offered.products = products.map((p) => p.id);
    await this.save(sessionId, next);
    return shape(ITEMS_SCREEN, itemsData(products, itemsSummary([], low > 0 ? `${low} product${low === 1 ? ' is' : 's are'} below the minimum stock here. They are listed first.` : undefined)));
  }

  private async onItems(user: RequestUser, sessionId: string, context: PoFlowContext, form: Record<string, unknown>): Promise<FlowEndpointResponse> {
    const order = context.order;
    if (!order) return this.start(user, sessionId);
    // Each item has a screen of its own, and the phone says which one it is on. Adding an item goes on to the next; only a problem
    // shows the same screen again (Meta: a refresh for validation).
    const here = itemsScreenNumber(form.n);
    const again = async (error: string): Promise<FlowEndpointResponse> => {
      const products = await this.productOptions(user, order.warehouseId);
      await this.save(sessionId, { ...context, offered: { ...context.offered, products: products.map((p) => p.id) } });
      return shape(itemsScreenId(here), itemsData(products, itemsSummary(context.lines), here), error);
    };

    const read = readItemsStep(form, context.offered.products);
    if (!read.ok) return again(read.problem);

    let lines = context.lines;
    let note: string | undefined;
    if (read.value.item) {
      const item = read.value.item;
      if (lines.length >= MAX_LINES) return again(`An order holds at most ${MAX_LINES} items. Review it, then send the rest as another order.`);
      let productId = item.productId;
      if (item.term) {
        const typed = await this.typedProduct(user, order.warehouseId, item.term);
        if ('problem' in typed) return again(typed.problem);
        productId = typed.id;
      }
      const added = await this.makeLine(user, order.warehouseId, { productId, quantity: item.quantity, rate: item.rate });
      if (typeof added === 'string') return again(added);
      lines = addLine(lines, added);
      note = `Added ${added.label}.`;
    }
    if (read.value.action === 'add' && here < MAX_ITEM_SCREENS) {
      const products = await this.productOptions(user, order.warehouseId);
      await this.save(sessionId, { ...context, lines, offered: { ...context.offered, products: products.map((p) => p.id) } });
      return shape(itemsScreenId(here + 1), itemsData(products, itemsSummary(lines, note), here + 1));
    }
    if (lines.length === 0) return again('Add at least one item first.');
    await this.save(sessionId, { ...context, lines });
    const supplierName = order.supplier.kind === 'typed' ? order.supplier.name : ((await this.prisma.supplier.findFirst({ where: { id: order.supplier.id, companyId: user.companyId! }, select: { supplierName: true } }))?.supplierName ?? '');
    const warehouseName = (await this.prisma.shop.findFirst({ where: { id: order.warehouseId }, select: { shopName: true } }))?.shopName ?? '';
    const pricesIncludeTax = await companyPricesIncludeTax(this.prisma, user.companyId);
    return shape(REVIEW_SCREEN, { review: reviewText({ order, supplierName, warehouseName, lines, pricesIncludeTax }) });
  }

  // ------------------------------------------------------------------ data

  private async productOptions(user: RequestUser, shopId: string, search?: string): Promise<FlowOption[]> {
    return (await this.productList(user, shopId, search)).options;
  }

  /**
   * The products of this company that the warehouse stocks. With no search, those running below their minimum come first (the most
   * short first), then the rest by code; a search lists what matches, by code. `low` is how many are running low.
   */
  private async productList(user: RequestUser, shopId: string, search?: string): Promise<{ options: FlowOption[]; low: number }> {
    const term = search?.trim();
    const where = { companyId: user.companyId!, isActive: true, plants: { some: { shopId } } };
    const select = { id: true, productCode: true, description: true } as const;
    const option = (p: { id: string; productCode: string; description: string }): FlowOption => ({ id: p.id, title: optionTitle(`${p.productCode} ${p.description}`) });
    if (term) {
      const rows = await this.prisma.product.findMany({
        where: { ...where, OR: [{ productCode: { contains: term, mode: 'insensitive' as const } }, { description: { contains: term, mode: 'insensitive' as const } }] },
        select,
        orderBy: { productCode: 'asc' },
        take: PRODUCT_OPTIONS,
      });
      return { options: rows.map(option), low: 0 };
    }
    const lowIds = await this.lowStock(user, shopId);
    const lowRows = lowIds.length ? await this.prisma.product.findMany({ where: { ...where, id: { in: lowIds } }, select }) : [];
    const byId = new Map(lowRows.map((p) => [p.id, p]));
    const lowFirst = lowIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
    const rest = await this.prisma.product.findMany({ where: { ...where, ...(lowFirst.length ? { id: { notIn: lowFirst.map((p) => p.id) } } : {}) }, select, orderBy: { productCode: 'asc' }, take: PRODUCT_OPTIONS - lowFirst.length });
    return { options: [...lowFirst, ...rest].map(option), low: lowFirst.length };
  }

  /** Ids of the products below their minimum stock in this warehouse, the most short first. Stock is counted as the product list counts it. */
  private async lowStock(user: RequestUser, shopId: string): Promise<string[]> {
    const plants = await this.prisma.productPlant.findMany({
      where: { shopId, isActive: true, minStockLevel: { gt: 0 }, product: { companyId: user.companyId!, isActive: true } },
      select: { productId: true, minStockLevel: true },
      take: 1000,
    });
    if (plants.length === 0) return [];
    const stock = await this.products.stockByProduct(user, plants.map((p) => p.productId), shopId);
    return plants
      .map((p) => ({ id: p.productId, short: Number(p.minStockLevel) - (stock.get(p.productId) ?? 0) }))
      .filter((p) => p.short > 0)
      .sort((a, b) => b.short - a.short)
      .slice(0, LOW_STOCK_FIRST)
      .map((p) => p.id);
  }

  /** A line from a chosen product, read again for this company and warehouse. A string is what to tell the person. */
  /** The product a typed code or name stands for in this warehouse, or what to tell the person (nothing, or too many). */
  private async typedProduct(user: RequestUser, shopId: string, term: string): Promise<{ id: string } | { problem: string }> {
    const rows = await this.prisma.product.findMany({
      where: {
        companyId: user.companyId!,
        isActive: true,
        plants: { some: { shopId } },
        OR: [{ productCode: { contains: term, mode: 'insensitive' as const } }, { description: { contains: term, mode: 'insensitive' as const } }],
      },
      select: { id: true, productCode: true, description: true },
      orderBy: { productCode: 'asc' },
      take: 6,
    });
    return pickTyped(term, rows.map((r) => ({ id: r.id, code: r.productCode, label: optionTitle(`${r.productCode} ${r.description}`) })));
  }

  private async makeLine(user: RequestUser, shopId: string, item: { productId: string; quantity: number; rate: number | null }): Promise<FlowLine | string> {
    const product = await this.prisma.product.findFirst({
      where: { id: item.productId, companyId: user.companyId!, isActive: true, plants: { some: { shopId } } },
      select: { id: true, productCode: true, description: true, uom: true, purchasePrice: true, hsnCode: true, gstRate: true, taxPreference: true },
    });
    if (!product) return 'That product is not available for this warehouse. Type its code or name, or choose another.';
    const rate = item.rate ?? Number(product.purchasePrice);
    if (!Number.isFinite(rate) || rate <= 0) return `${product.productCode} has no usual price. Type the rate.`;
    const hsnRates = await loadHsnRates(this.prisma, user.companyId!);
    const gst = Number(itemTaxFor(hsnRates, { hsnCode: product.hsnCode, productRate: product.gstRate }).gstRate);
    return { productId: product.id, label: `${product.productCode} ${product.description}`.slice(0, 60), uom: product.uom, quantity: item.quantity, rate, taxPercent: poLineTaxPercent(product, gst) };
  }

  private async save(sessionId: string, context: PoFlowContext): Promise<void> {
    if (!(await this.sessions.saveContext(sessionId, context as unknown as Prisma.InputJsonValue))) this.logger.warn(`Purchase order form: the session ${sessionId} was no longer open when it was saved`);
  }
}

/**
 * A screen's reply as the form is published: the starting values go into `init_values` and an empty one is left out, so a required
 * field opens clean (form-init.ts, the same as for a form sent as a message). An error is shown on the screen it is on.
 */
export function shape(screen: string, data: object, error?: string): FlowEndpointResponse {
  const shaped = formInitData(PURCHASE_ORDER_V2_FLOW_JSON, screen, data as Record<string, unknown>);
  return { screen, data: { ...shaped, ...(error ? { error_message: error } : {}) } };
}

const unavailable = (): FlowEndpointResponse => ({ data: { error_message: FLOW_UNAVAILABLE_MESSAGE } });

/** The session's saved progress, or a fresh one: it is only ever read back as what this endpoint wrote, but is checked all the same. */
export function readContext(raw: unknown): PoFlowContext {
  if (!raw || typeof raw !== 'object') return empty();
  const c = raw as Partial<PoFlowContext>;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    offered: { suppliers: strings(c.offered?.suppliers), warehouses: strings(c.offered?.warehouses), products: strings(c.offered?.products) },
    ...(c.order && typeof c.order === 'object' ? { order: c.order } : {}),
    lines: Array.isArray(c.lines) ? c.lines.filter((l): l is FlowLine => Boolean(l) && typeof l === 'object' && typeof (l as FlowLine).productId === 'string') : [],
  };
}

/** The same product at the same rate is one line with more quantity; anything else is a new line. */
export function addLine(lines: FlowLine[], line: FlowLine): FlowLine[] {
  const same = lines.findIndex((l) => l.productId === line.productId && l.rate === line.rate);
  if (same < 0) return [...lines, line];
  return lines.map((l, i) => (i === same ? { ...l, quantity: Math.round((l.quantity + line.quantity) * 1000) / 1000 } : l));
}

export function orderData(
  lists: { suppliers: Array<{ id: string; name: string }>; warehouses: Array<{ id: string; name: string }> },
  init: { supplier?: string; supplierName?: string; warehouse?: string; poDate?: string; paymentTerms?: string; remarks?: string },
): OrderScreenData {
  return {
    suppliers: [...lists.suppliers.map((s) => ({ id: s.id, title: optionTitle(s.name) })), OTHER_SUPPLIER_V2],
    warehouses: lists.warehouses.map((w) => ({ id: w.id, title: optionTitle(w.name) })),
    payment_terms_options: PAYMENT_TERMS_OPTIONS,
    init_supplier: init.supplier ?? '',
    init_supplier_name: init.supplierName ?? '',
    init_warehouse: init.warehouse ?? '',
    init_po_date: init.poDate || today(),
    init_payment_terms: init.paymentTerms || DEFAULT_PO_PAYMENT_TERMS,
    init_remarks: init.remarks ?? '',
  };
}

export function itemsData(products: FlowOption[], summary: string, n = 1): ItemsScreenData {
  return { products, next_actions: nextActions(n), summary, init_product: '', init_quantity: '', init_rate: '', init_search: '', init_next: n < MAX_ITEM_SCREENS ? 'add' : 'review' };
}
