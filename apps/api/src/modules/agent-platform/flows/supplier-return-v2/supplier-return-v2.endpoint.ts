import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DocumentStatus, Prisma, ReturnStatus } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import { LinkService } from '../../link/link.service';
import { FlowEndpointService, FLOW_UNAVAILABLE_MESSAGE, type FlowEndpointHandler, type FlowEndpointResponse, type FlowRequest } from '../endpoint/flow-endpoint.service';
import type { FlowOption } from '../flow-json-builders';
import { optionTitle } from '../flow-json-limits';
import { FlowSessionService } from '../flow-session.service';
import { itemsScreenId, itemsScreenNumber, MAX_ITEM_SCREENS, nextActions } from '../item-chain';
import { liveShape, typedValue } from '../live-form';
import { SupplierReturnV2FormService } from './supplier-return-v2.form.service';
import {
  LINES_SCREEN,
  RECEIPT_SCREEN,
  RETURN_REASONS,
  REVIEW_SCREEN,
  SUPPLIER_RETURN_V2_FLOW,
  SUPPLIER_RETURN_V2_FLOW_JSON,
  type LinesScreenData,
  type ReceiptScreenData,
} from './supplier-return-v2.flow';
import { addLine, linesSummary, MAX_LINES, readLinesStep, readReceiptStep, reviewText, type ReturnFlowContext, type ReturnLine } from './supplier-return-v2.state';

/** A dropdown holds 200 options. */
const LINE_OPTIONS = 199;
/** Returns that still hold goods back from a receipt line: the same statuses the API counts when it checks a return. */
const COUNTED: ReturnStatus[] = [ReturnStatus.DRAFT, ReturnStatus.SUBMITTED, ReturnStatus.ACKNOWLEDGED, ReturnStatus.DONE, ReturnStatus.POSTED];

type ReturnableLine = { grItemId: string; productId: string; code: string; description: string; uom: string; left: number };

const empty = (): ReturnFlowContext => ({ offered: { receipts: [], lines: [] }, lines: [] });

/**
 * Serves the live supplier return form (supplier-return-v2.flow.ts), built like the purchase order form: the return is built
 * here, in the form's session, one step at a time; every id is checked against what was offered; the receipt and its lines are read
 * again for this person's stores. What is left to return on a line is what the API itself allows: what was received less what
 * every earlier return that still holds goods already took. Nothing is created: the finished return is a draft the person approves in
 * the chat. It runs with system access (the endpoint has no signed-in person), so every read names the company or the person's stores.
 */
@Injectable()
export class SupplierReturnFlowEndpoint implements FlowEndpointHandler, OnModuleInit {
  readonly key = SUPPLIER_RETURN_V2_FLOW;
  private readonly logger = new Logger(SupplierReturnFlowEndpoint.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: FlowSessionService,
    private readonly form: SupplierReturnV2FormService,
    private readonly links: LinkService,
    private readonly endpoint: FlowEndpointService,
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
    if (!(await this.form.mayCreate(user))) return { data: { error_message: 'Your account may not return goods to a supplier.' } };

    const context = readContext(session.context);
    const data = request.data ?? {};
    if (request.action === 'INIT') return this.start(user, session.id);
    if (request.action === 'data_exchange' && data.step === 'receipt') return this.onReceipt(user, session.id, context, data);
    if (request.action === 'data_exchange' && data.step === 'lines') return this.onLines(user, session.id, context, data);
    return unavailable();
  }

  // ------------------------------------------------------------------ the screens

  private async start(user: RequestUser, sessionId: string): Promise<FlowEndpointResponse> {
    const receipts = await this.form.loadReceipts(user);
    if (receipts.length === 0) return { data: { error_message: 'There is no posted goods receipt to return goods against.' } };
    await this.save(sessionId, { offered: { receipts: receipts.map((r) => r.id), lines: [] }, lines: [] });
    return liveShape(SUPPLIER_RETURN_V2_FLOW_JSON, RECEIPT_SCREEN, receiptData(receipts, {}));
  }

  private async onReceipt(user: RequestUser, sessionId: string, context: ReturnFlowContext, form: Record<string, unknown>): Promise<FlowEndpointResponse> {
    const redo = async (problem: string): Promise<FlowEndpointResponse> => {
      const receipts = (await this.form.loadReceipts(user)).filter((r) => context.offered.receipts.includes(r.id));
      return liveShape(SUPPLIER_RETURN_V2_FLOW_JSON, RECEIPT_SCREEN, receiptData(receipts, { receipt: typedValue(form, 'receipt'), reason: typedValue(form, 'reason'), remarks: typedValue(form, 'remarks') }), problem);
    };
    const read = readReceiptStep(form, context.offered);
    if (!read.ok) return redo(read.problem);
    const found = await this.returnableLines(user, read.value.receiptId);
    if (!found) return redo('That goods receipt is no longer available. Choose another.');
    // The draft is made against the supplier on file (found by the name on the receipt); without one it would arrive blocked.
    const supplier = await this.prisma.supplier.findFirst({ where: { companyId: user.companyId!, isActive: true, supplierName: { equals: found.supplier, mode: 'insensitive' } }, select: { id: true } });
    if (!supplier) return redo(`${found.supplier} is not an active supplier on file, so a return cannot be made from here. Return those goods in the app.`);
    if (found.lines.length === 0) {
      return redo(found.serialised > 0 ? 'Nothing on that receipt can be returned here: its items are tracked by serial number. Return them in the app.' : 'Nothing is left to return on that receipt.');
    }
    await this.save(sessionId, { ...context, header: read.value, lines: [], offered: { ...context.offered, lines: found.lines.map((l) => l.grItemId) } });
    return liveShape(SUPPLIER_RETURN_V2_FLOW_JSON, LINES_SCREEN, linesData(found.lines, linesSummary([], found.serialised > 0 ? `${found.serialised} serial-numbered item${found.serialised === 1 ? ' is' : 's are'} not listed: return them in the app.` : undefined)));
  }

  private async onLines(user: RequestUser, sessionId: string, context: ReturnFlowContext, form: Record<string, unknown>): Promise<FlowEndpointResponse> {
    const header = context.header;
    if (!header) return this.start(user, sessionId);
    const found = await this.returnableLines(user, header.receiptId);
    if (!found) return { data: { error_message: 'That goods receipt is no longer available. Open the menu and start again.' } };
    const left = new Map(found.lines.map((l) => [l.grItemId, l]));
    // Each item has a screen of its own, and the phone says which one it is on. Adding an item goes on to the next; only a problem
    // shows the same screen again (Meta: a refresh for validation).
    const here = itemsScreenNumber(form.n);
    const again = async (error: string): Promise<FlowEndpointResponse> => {
      await this.save(sessionId, { ...context, offered: { ...context.offered, lines: found.lines.map((l) => l.grItemId) } });
      return liveShape(SUPPLIER_RETURN_V2_FLOW_JSON, itemsScreenId(here), linesData(found.lines, linesSummary(context.lines), here), error);
    };

    const read = readLinesStep(form, context.offered.lines);
    if (!read.ok) return again(read.problem);

    let lines = context.lines;
    let note: string | undefined;
    if (read.value.item) {
      const item = read.value.item;
      const line = left.get(item.grItemId);
      if (!line) return again('That item has nothing left to return. Choose another.');
      const already = lines.find((l) => l.grItemId === item.grItemId)?.quantity ?? 0;
      if (already + item.quantity > line.left) return again(`Only ${line.left} ${line.uom} of ${line.code} can still be returned${already > 0 ? ` (${already} is already on this return)` : ''}.`);
      if (!lines.some((l) => l.grItemId === item.grItemId) && lines.length >= MAX_LINES) return again(`A return holds at most ${MAX_LINES} items. Review it, then make the rest as another return.`);
      lines = addLine(lines, { grItemId: line.grItemId, productId: line.productId, label: `${line.code} ${line.description}`.slice(0, 60), uom: line.uom, quantity: item.quantity });
      note = `Added ${line.code}.`;
    }
    if (read.value.action === 'add' && here < MAX_ITEM_SCREENS) {
      await this.save(sessionId, { ...context, lines, offered: { ...context.offered, lines: found.lines.map((l) => l.grItemId) } });
      return liveShape(SUPPLIER_RETURN_V2_FLOW_JSON, itemsScreenId(here + 1), linesData(found.lines, linesSummary(lines, note), here + 1));
    }
    if (lines.length === 0) return again('Add at least one item first.');
    await this.save(sessionId, { ...context, lines });
    return liveShape(SUPPLIER_RETURN_V2_FLOW_JSON, REVIEW_SCREEN, { review: reviewText({ header, receiptNumber: found.number, supplierName: found.supplier, lines }) });
  }

  // ------------------------------------------------------------------ data

  /**
   * The lines of a posted goods receipt that can still go back, with how much: what was received less what the returns that still
   * hold goods already took. A serial-numbered product is left out (it needs its serial numbers), and counted so the form can say so.
   * Null when the receipt is not a posted one of this person's stores.
   */
  async returnableLines(user: RequestUser, receiptId: string): Promise<{ number: string; supplier: string; shopId: string; lines: ReturnableLine[]; serialised: number } | null> {
    const receipt = await this.prisma.goodsReceiptHeader.findFirst({
      where: { id: receiptId, status: DocumentStatus.POSTED, shopId: { in: accessibleShopIds(user) }, shop: { companyId: user.companyId! } },
      select: {
        grNumber: true,
        supplierName: true,
        shopId: true,
        items: { select: { id: true, productId: true, quantity: true, uom: true, product: { select: { productCode: true, description: true, isSerialised: true } } }, orderBy: { id: 'asc' }, take: 500 },
      },
    });
    if (!receipt) return null;
    const taken = await this.prisma.supplierReturnItem.findMany({
      where: { goodsReceiptItemId: { in: receipt.items.map((i) => i.id) }, header: { status: { in: COUNTED } } },
      select: { goodsReceiptItemId: true, quantity: true },
    });
    const reserved = new Map<string, Prisma.Decimal>();
    for (const t of taken) if (t.goodsReceiptItemId) reserved.set(t.goodsReceiptItemId, (reserved.get(t.goodsReceiptItemId) ?? new Prisma.Decimal(0)).add(t.quantity));
    let serialised = 0;
    const lines: ReturnableLine[] = [];
    for (const item of receipt.items) {
      const left = Number(new Prisma.Decimal(item.quantity).sub(reserved.get(item.id) ?? 0));
      if (left <= 0) continue;
      if (item.product.isSerialised) {
        serialised += 1;
        continue;
      }
      lines.push({ grItemId: item.id, productId: item.productId, code: item.product.productCode, description: item.product.description, uom: item.uom, left: Math.round(left * 1000) / 1000 });
    }
    return { number: receipt.grNumber, supplier: receipt.supplierName, shopId: receipt.shopId, lines: lines.slice(0, LINE_OPTIONS), serialised };
  }

  private async save(sessionId: string, context: ReturnFlowContext): Promise<void> {
    if (!(await this.sessions.saveContext(sessionId, context as unknown as Prisma.InputJsonValue))) this.logger.warn(`Supplier return form: the session ${sessionId} was no longer open when it was saved`);
  }
}

const unavailable = (): FlowEndpointResponse => ({ data: { error_message: FLOW_UNAVAILABLE_MESSAGE } });

/** The session's saved progress, or a fresh one: it is only ever read back as what this endpoint wrote, but is checked all the same. */
export function readContext(raw: unknown): ReturnFlowContext {
  if (!raw || typeof raw !== 'object') return empty();
  const c = raw as Partial<ReturnFlowContext>;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    offered: { receipts: strings(c.offered?.receipts), lines: strings(c.offered?.lines) },
    ...(c.header && typeof c.header === 'object' ? { header: c.header } : {}),
    lines: Array.isArray(c.lines) ? c.lines.filter((l): l is ReturnLine => Boolean(l) && typeof l === 'object' && typeof (l as ReturnLine).grItemId === 'string') : [],
  };
}

export function receiptData(receipts: Array<{ id: string; number: string; supplier: string }>, init: { receipt?: string; reason?: string; remarks?: string }): ReceiptScreenData {
  return {
    receipts: receipts.map((r) => ({ id: r.id, title: optionTitle(`${r.number} ${r.supplier}`) })),
    reasons: RETURN_REASONS,
    init_receipt: init.receipt ?? '',
    init_reason: init.reason ?? '',
    init_remarks: init.remarks ?? '',
  };
}

export function linesData(lines: ReturnableLine[], summary: string, n = 1): LinesScreenData {
  const options: FlowOption[] = lines.map((l) => ({ id: l.grItemId, title: optionTitle(`${l.code} (${l.left} ${l.uom} left)`) }));
  return { lines: options, next_actions: nextActions(n), summary, init_line: '', init_quantity: '', init_next: n < MAX_ITEM_SCREENS ? 'add' : 'review' };
}
