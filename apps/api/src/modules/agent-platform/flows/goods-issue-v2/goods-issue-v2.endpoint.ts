import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { ProductsService } from '@/modules/products/products.service';
import { PrismaService } from '@/prisma/prisma.service';
import { LinkService } from '../../link/link.service';
import { FlowEndpointService, FLOW_UNAVAILABLE_MESSAGE, type FlowEndpointHandler, type FlowEndpointResponse, type FlowRequest } from '../endpoint/flow-endpoint.service';
import type { FlowOption } from '../flow-json-builders';
import { optionTitle } from '../flow-json-limits';
import { FlowSessionService } from '../flow-session.service';
import { liveShape, typedValue } from '../live-form';
import { GoodsIssueV2FormService } from './goods-issue-v2.form.service';
import {
  GOODS_ISSUE_V2_FLOW,
  GOODS_ISSUE_V2_FLOW_JSON,
  ISSUE_SCREEN,
  ISSUE_TYPE_OPTIONS,
  ITEMS_SCREEN,
  NEXT_ACTIONS,
  REVIEW_SCREEN,
  type IssueScreenData,
  type ItemsScreenData,
} from './goods-issue-v2.flow';
import { addLine, itemsSummary, MAX_LINES, readIssueStep, readItemsStep, reviewText, type GiFlowContext, type GiLine } from './goods-issue-v2.state';

/** A product dropdown holds 200 options; the form lists at most this many and a search narrows them. */
const PRODUCT_OPTIONS = 199;

const empty = (): GiFlowContext => ({ offered: { warehouses: [], products: [] }, lines: [] });

/**
 * Serves the live goods issue form (goods-issue-v2.flow.ts), the way PurchaseOrderFlowEndpoint serves the purchase order form:
 * the issue is built here, in the form's session, one step at a time; every id is checked against what was offered; every
 * product is read again for this person's company and the chosen store. Nothing is created: the finished issue is a draft the
 * person approves in the chat. It runs with system access (the endpoint has no signed-in person), so every read names the company.
 */
@Injectable()
export class GoodsIssueFlowEndpoint implements FlowEndpointHandler, OnModuleInit {
  readonly key = GOODS_ISSUE_V2_FLOW;
  private readonly logger = new Logger(GoodsIssueFlowEndpoint.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: FlowSessionService,
    private readonly form: GoodsIssueV2FormService,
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
    if (!(await this.form.mayCreate(user))) return { data: { error_message: 'Your account may not issue stock.' } };

    const context = readContext(session.context);
    const data = request.data ?? {};
    if (request.action === 'INIT') return this.start(user, session.id);
    if (request.action === 'data_exchange' && data.step === 'issue') return this.onIssue(user, session.id, context, data);
    if (request.action === 'data_exchange' && data.step === 'items') return this.onItems(user, session.id, context, data);
    return unavailable();
  }

  // ------------------------------------------------------------------ the screens

  private async start(user: RequestUser, sessionId: string): Promise<FlowEndpointResponse> {
    const warehouses = (await this.form.loadWarehouses(user)).slice(0, 199);
    const warehouse = warehouses.find((w) => w.id === user.shopId) ?? (warehouses.length === 1 ? warehouses[0] : undefined);
    await this.save(sessionId, { offered: { warehouses: warehouses.map((w) => w.id), products: [] }, lines: [] });
    return liveShape(GOODS_ISSUE_V2_FLOW_JSON, ISSUE_SCREEN, issueData(warehouses, { warehouse: warehouse?.id ?? '' }));
  }

  private async onIssue(user: RequestUser, sessionId: string, context: GiFlowContext, form: Record<string, unknown>): Promise<FlowEndpointResponse> {
    const read = readIssueStep(form, context.offered, new Date());
    if (!read.ok) {
      const offered = (await this.form.loadWarehouses(user)).filter((w) => context.offered.warehouses.includes(w.id));
      return liveShape(GOODS_ISSUE_V2_FLOW_JSON, ISSUE_SCREEN, issueData(offered, { warehouse: typedValue(form, 'warehouse'), issueType: typedValue(form, 'issue_type'), reason: typedValue(form, 'reason') }), read.problem);
    }
    const products = await this.productOptions(user, read.value.warehouseId);
    await this.save(sessionId, { ...context, issue: read.value, lines: [], offered: { ...context.offered, products: products.map((p) => p.id) } });
    return liveShape(GOODS_ISSUE_V2_FLOW_JSON, ITEMS_SCREEN, itemsData(products, itemsSummary([])));
  }

  private async onItems(user: RequestUser, sessionId: string, context: GiFlowContext, form: Record<string, unknown>): Promise<FlowEndpointResponse> {
    const issue = context.issue;
    if (!issue) return this.start(user, sessionId);
    const again = async (note: string | undefined, error: string | undefined, search?: string): Promise<FlowEndpointResponse> => {
      const products = await this.productOptions(user, issue.warehouseId, search);
      await this.save(sessionId, { ...context, offered: { ...context.offered, products: products.map((p) => p.id) } });
      return liveShape(GOODS_ISSUE_V2_FLOW_JSON, ITEMS_SCREEN, itemsData(products, itemsSummary(context.lines, note), { search }), error);
    };

    const read = readItemsStep(form, context.offered.products);
    if (!read.ok) return again(undefined, read.problem);
    if (read.value.action === 'search') {
      const found = await this.productOptions(user, issue.warehouseId, read.value.term);
      if (found.length === 0) return again(`No product matches “${read.value.term}”. Showing the usual list.`, undefined);
      await this.save(sessionId, { ...context, offered: { ...context.offered, products: found.map((p) => p.id) } });
      return liveShape(GOODS_ISSUE_V2_FLOW_JSON, ITEMS_SCREEN, itemsData(found, itemsSummary(context.lines, `Showing products matching “${read.value.term}”.`), { search: read.value.term }));
    }

    let lines = context.lines;
    let note: string | undefined;
    if (read.value.item) {
      const added = await this.makeLine(user, issue.warehouseId, read.value.item);
      if (typeof added === 'string') return again(undefined, added);
      if (!lines.some((l) => l.productId === added.line.productId) && lines.length >= MAX_LINES) return again(undefined, `An issue holds at most ${MAX_LINES} items. Review it, then make the rest as another issue.`);
      lines = addLine(lines, added.line);
      const total = lines.find((l) => l.productId === added.line.productId)!.quantity;
      note = `Added ${added.line.label}.${added.onHand === null ? '' : total > added.onHand ? ` ⚠️ Only ${added.onHand} ${added.line.uom} on hand here.` : ` ${added.onHand} ${added.line.uom} on hand here.`}`;
    }
    if (read.value.action === 'add') {
      await this.save(sessionId, { ...context, lines });
      const products = await this.productOptions(user, issue.warehouseId);
      return liveShape(GOODS_ISSUE_V2_FLOW_JSON, ITEMS_SCREEN, itemsData(products, itemsSummary(lines, note)));
    }
    if (lines.length === 0) return again(undefined, 'Add at least one item first.');
    await this.save(sessionId, { ...context, lines });
    const warehouseName = (await this.prisma.shop.findFirst({ where: { id: issue.warehouseId }, select: { shopName: true } }))?.shopName ?? '';
    return liveShape(GOODS_ISSUE_V2_FLOW_JSON, REVIEW_SCREEN, { review: reviewText({ issue, warehouseName, lines }) });
  }

  // ------------------------------------------------------------------ data

  /** The products of this company that the store stocks: by code, or those matching a search. */
  private async productOptions(user: RequestUser, shopId: string, search?: string): Promise<FlowOption[]> {
    const term = search?.trim();
    const rows = await this.prisma.product.findMany({
      where: {
        companyId: user.companyId!,
        isActive: true,
        plants: { some: { shopId } },
        ...(term ? { OR: [{ productCode: { contains: term, mode: 'insensitive' as const } }, { description: { contains: term, mode: 'insensitive' as const } }] } : {}),
      },
      select: { id: true, productCode: true, description: true },
      orderBy: { productCode: 'asc' },
      take: PRODUCT_OPTIONS,
    });
    return rows.map((p) => ({ id: p.id, title: optionTitle(`${p.productCode} ${p.description}`) }));
  }

  /** A line from a chosen product, read again for this company and store, with what is on hand. A string is what to tell the person. */
  private async makeLine(user: RequestUser, shopId: string, item: { productId: string; quantity: number }): Promise<{ line: GiLine; onHand: number | null } | string> {
    const product = await this.prisma.product.findFirst({
      where: { id: item.productId, companyId: user.companyId!, isActive: true, plants: { some: { shopId } } },
      select: { id: true, productCode: true, description: true, uom: true, isSerialised: true },
    });
    if (!product) return 'That product is not available for this store. Search for it, or choose another.';
    // A serial-numbered product needs its serial numbers, which this form does not take.
    if (product.isSerialised) return `${product.productCode} is tracked by serial number. Issue it in the app, where its serial numbers are entered.`;
    let onHand: number | null = null;
    try {
      onHand = (await this.products.stockByProduct(user, [product.id], shopId)).get(product.id) ?? 0;
    } catch {
      onHand = null;
    }
    return { line: { productId: product.id, label: `${product.productCode} ${product.description}`.slice(0, 60), uom: product.uom || 'NOS', quantity: item.quantity }, onHand };
  }

  private async save(sessionId: string, context: GiFlowContext): Promise<void> {
    if (!(await this.sessions.saveContext(sessionId, context as unknown as Prisma.InputJsonValue))) this.logger.warn(`Goods issue form: the session ${sessionId} was no longer open when it was saved`);
  }
}

const unavailable = (): FlowEndpointResponse => ({ data: { error_message: FLOW_UNAVAILABLE_MESSAGE } });

/** The session's saved progress, or a fresh one: it is only ever read back as what this endpoint wrote, but is checked all the same. */
export function readContext(raw: unknown): GiFlowContext {
  if (!raw || typeof raw !== 'object') return empty();
  const c = raw as Partial<GiFlowContext>;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    offered: { warehouses: strings(c.offered?.warehouses), products: strings(c.offered?.products) },
    ...(c.issue && typeof c.issue === 'object' ? { issue: c.issue } : {}),
    lines: Array.isArray(c.lines) ? c.lines.filter((l): l is GiLine => Boolean(l) && typeof l === 'object' && typeof (l as GiLine).productId === 'string') : [],
  };
}

export function issueData(warehouses: Array<{ id: string; name: string }>, init: { warehouse?: string; issueType?: string; reason?: string }): IssueScreenData {
  return {
    warehouses: warehouses.map((w) => ({ id: w.id, title: optionTitle(w.name) })),
    issue_types: ISSUE_TYPE_OPTIONS,
    init_warehouse: init.warehouse ?? '',
    init_issue_type: init.issueType || 'Usage',
    init_reason: init.reason ?? '',
  };
}

export function itemsData(products: FlowOption[], summary: string, init: { search?: string } = {}): ItemsScreenData {
  return { products, next_actions: NEXT_ACTIONS, summary, init_product: '', init_quantity: '', init_search: init.search ?? '', init_next: 'add' };
}
