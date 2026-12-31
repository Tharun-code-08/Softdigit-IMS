import { Injectable, OnModuleInit } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { ToolRegistry, type AgentFeatureFlag, type AgentToolContext } from '../ai/tools/tool-registry';
import type { DraftAction } from './reading-draft';
import { ReadingDraftService } from './reading-draft.service';
import { ReadingMatchService } from './reading-match.service';
import { ReadingStoreService } from './reading-store.service';
import { parseReading } from './reading.schema';
import { MAX_READING_LINES, type MatchedReading, type Reading, type ReadingKind } from './reading.types';
import { ToolRefusal } from '../ai/tools/tool-refusal';

/** What kind of paper a typed list stands in for, so matching and the draft treat it the same way. */
const KIND_OF: Record<DraftAction, ReadingKind> = {
  purchase_order: 'PURCHASE_ORDER',
  goods_receipt: 'PURCHASE_ORDER',
  add_products: 'PRODUCT_LIST',
  sales_order: 'SALES_ORDER',
  quotation: 'QUOTATION_REQUEST',
  stocktake: 'STOCK_COUNT',
  opening_stock: 'OPENING_STOCK',
  price_change: 'PRICE_LIST',
  customer_return: 'RETURN_NOTE',
  delivery_note: 'DELIVERY_NOTE',
  supplier_return: 'RETURN_NOTE',
  supplier_bill: 'SUPPLIER_BILL',
  goods_issue: 'GOODS_ISSUE',
  gi_return: 'STOCK_RETURN',
};

const CUSTOMER_SIDE: ReadonlySet<DraftAction> = new Set(['sales_order', 'quotation', 'customer_return', 'delivery_note']);
const SUPPLIER_SIDE: ReadonlySet<DraftAction> = new Set(['purchase_order', 'goods_receipt', 'supplier_return', 'supplier_bill']);

/**
 * The records chat had no tool for (they could only be made from a photo), grouped by the assistant area that may be
 * switched off. A purchase order, a sales order and one product keep their own tools (create_purchase_order, ...).
 */
const GROUPS: ReadonlyArray<{ name: string; flag: AgentFeatureFlag; permission: string | readonly string[]; actions: Array<[DraftAction, string]> }> = [
  {
    name: 'draft_sales_document_from_message',
    flag: 'sales',
    permission: 'shop:write',
    actions: [
      ['quotation', 'a quotation for a customer'],
      ['customer_return', 'a customer return (goods a customer sent back)'],
      ['delivery_note', "a delivery note against one of that customer's confirmed sales orders"],
    ],
  },
  {
    name: 'draft_purchase_document_from_message',
    flag: 'purchase',
    permission: ['shop:write', 'billing:write'],
    actions: [
      ['supplier_return', 'a return to a supplier, against the goods receipt the items came in on'],
      ['supplier_bill', "a supplier's bill against the goods received from them (the books get the bill)"],
    ],
  },
  {
    name: 'draft_stock_change_from_message',
    flag: 'stock',
    permission: ['shop:write', 'product:write'],
    actions: [
      ['add_products', 'several new products at once'],
      ['stocktake', 'a stock count, sent to an approver'],
      ['opening_stock', 'opening stock (REPLACES the stock on hand of each product listed)'],
      ['price_change', 'new selling prices for products already in the shop'],
    ],
  },
];

export type TypedLine = { name: string; quantity: number | null; unit: string | null; rate: number | null; code: string | null; /** Goods received: as the person gave them. */ batch?: string; expiry?: string };

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const figure = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(/[,₹\s]/g, '')) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** The lines as the person gave them, cleaned; at most MAX_READING_LINES. */
export function typedLines(raw: unknown): TypedLine[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((l: Record<string, unknown>) => ({
      name: text(l?.name, 200) ?? '',
      quantity: figure(l?.quantity),
      unit: text(l?.unit, 20),
      rate: figure(l?.rate),
      code: text(l?.code, 60),
    }))
    .filter((l) => l.name)
    .slice(0, MAX_READING_LINES);
}

/** A typed list in the shape of a reading, so it is matched and drafted exactly like a photo of the same list. */
export function typedReading(action: DraftAction, lines: TypedLine[], party: string | null, date: string | null): Reading {
  const role = CUSTOMER_SIDE.has(action) ? 'customer' : SUPPLIER_SIDE.has(action) ? 'supplier' : 'unknown';
  const reading: Reading = {
    kind: KIND_OF[action],
    language: 'en',
    legibility: 'clear',
    party: party ? { name: party, phone: null, gstin: null, role } : null,
    date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    reference: null,
    total: null,
    lines: lines.map((l) => ({
      written: l.name,
      english: l.name,
      code: l.code,
      quantity: l.quantity,
      unit: l.unit,
      rate: l.rate,
      amount: l.quantity !== null && l.rate !== null ? Math.round(l.quantity * l.rate * 100) / 100 : null,
      mrp: null,
      crossedOut: false,
      note: null,
      unclear: [],
    })),
    transcript: lines.map((l) => [l.name, l.quantity ?? '', l.unit ?? '', l.rate === null ? '' : `@ ${l.rate}`].join(' ').trim()).join('\n'),
    notes: null,
  };
  // The same checks a photo's reading goes through (figures cleaned, empty lines dropped).
  return parseReading(JSON.stringify(reading)).reading;
}

/**
 * Anything chat could only make from a photo can be made from words too: a typed or spoken list ("quotation for Ravi:
 * 10 Parle-G at 9, 5 Good Day at 30") is kept as a reading with no photo and drafted by the same code as a photo of
 * that list, so the person gets the same review, the same `edit_draft` changes and the same approval.
 */
@Injectable()
export class TypedReadingService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly drafts: ReadingDraftService,
    private readonly matcher: ReadingMatchService,
    private readonly store: ReadingStoreService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    for (const group of GROUPS) {
      const kinds = group.actions.map(([action]) => action);
      this.registry.register({
        name: group.name,
        description:
          'Draft one of these from what the person typed or said (no photo needed): ' +
          group.actions.map(([action, what]) => `${action} = ${what}`).join('; ') +
          '. Copy each line exactly as the person gave it: the item, quantity, unit and rate they said; leave out a figure they did not give, never guess one. ' +
          'This does NOT create anything; the person approves the draft first, and a draft that needs something (a record to pick, an approver, a reason) asks them. ' +
          'Relay the returned summary verbatim.',
        inputSchema: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: kinds },
            lines: {
              type: 'array',
              minItems: 1,
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string', description: 'The item as the person said it' },
                  quantity: { type: 'number' },
                  unit: { type: 'string' },
                  rate: { type: 'number', description: 'Price for one unit, only when the person gave it' },
                  code: { type: 'string', description: 'A product code the person gave' },
                },
                required: ['name'],
              },
            },
            ...(group.flag === 'stock' ? {} : { [group.flag === 'sales' ? 'customer' : 'supplier']: { type: 'string' } }),
            date: { type: 'string', description: 'YYYY-MM-DD, only when the person gave one' },
            shop_id: { type: 'string', description: "Warehouse id (defaults to the person's shop)" },
            remarks: { type: 'string' },
          },
          required: ['action', 'lines'],
        },
        requiredPermission: group.permission,
        featureFlag: group.flag,
        version: 1,
        confirmationRequired: true,
        costLevel: 'low',
        auditRequired: true,
        handler: (ctx, input) => this.draft(ctx, input, kinds),
      });
    }
  }

  async draft(ctx: AgentToolContext, input: Record<string, unknown>, allowed: DraftAction[]): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) throw new Error('Drafting is only available in a chat conversation');
    const action = input.action as DraftAction;
    if (!allowed.includes(action)) throw new ToolRefusal(`action must be one of ${allowed.join(', ')}`);
    const lines = typedLines(input.lines);
    if (!lines.length) throw new ToolRefusal('Give at least one line with the item name');
    const party = text(input.customer, 120) ?? text(input.supplier, 120);
    const number = await this.saveTyped({ user: ctx.user, companyId: ctx.companyId, conversationId: ctx.conversationId, turnId: ctx.turnId, action, lines, party, date: text(input.date, 10) });
    return this.drafts.draftFromTool(ctx, { ...input, reading: number }, action);
  }

  /**
   * An order the tools could not draft whole, because a product on it is not surely known: kept as a list draft, so nothing the
   * person said is lost, and each open line is settled by a tap (one of the close products, a new product, or left out).
   */
  async draftOpen(ctx: AgentToolContext, action: DraftAction, input: { lines: TypedLine[]; party: string | null; date?: string | null; shopId?: string; remarks?: string; reason?: string }): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) throw new Error('Drafting is only available in a chat conversation');
    const number = await this.saveTyped({ user: ctx.user, companyId: ctx.companyId, conversationId: ctx.conversationId, turnId: ctx.turnId, action, lines: input.lines, party: input.party, date: input.date ?? null });
    return this.drafts.draftFromTool(ctx, { reading: number, ...(input.shopId ? { shop_id: input.shopId } : {}), ...(input.remarks ? { remarks: input.remarks } : {}), ...(input.reason ? { reason: input.reason } : {}), ...(input.lines.some((l) => l.batch || l.expiry) ? { received: input.lines.map(({ batch, expiry }) => ({ ...(batch ? { batch } : {}), ...(expiry ? { expiry } : {}) })) } : {}) }, action);
  }

  /**
   * Keeps a typed list as a reading with no photo, matched to the company's products, and returns its number. The assistant's
   * tools and the WhatsApp purchase order form both come through here, so a typed list is drafted like a photo of it.
   */
  async saveTyped(input: { user: RequestUser; companyId: string; conversationId: string; turnId?: string; action: DraftAction; lines: TypedLine[]; party: string | null; date: string | null }): Promise<number> {
    const reading = typedReading(input.action, input.lines, input.party, input.date);
    const matched = await this.matcher.match(input.companyId, { reading, truncated: false }, { typed: true });
    return this.keep(input, reading, matched);
  }

  /**
   * Keeps a list whose products the person already chose (the live purchase order form's lines) as a reading with no photo.
   * Each line is set to its product as chosen, never guessed from its name, so two products with the same name cannot be mixed
   * up; a listed supplier is set the same way. Everything else is as for a typed list.
   */
  async saveChosen(input: {
    user: RequestUser;
    companyId: string;
    conversationId: string;
    action: DraftAction;
    lines: Array<TypedLine & { productId: string; label: string; uom: string }>;
    party: string | null;
    supplierId: string | null;
    date: string | null;
  }): Promise<number> {
    const reading = typedReading(input.action, input.lines, input.party, input.date);
    const matched = await this.matcher.match(input.companyId, { reading, truncated: false });
    // A line the reading cleaned away would shift every choice after it: refuse rather than attach products to the wrong lines.
    if (matched.lines.length !== input.lines.length) throw new ToolRefusal('The order could not be read line by line. Please start the form again.');
    const chosen: MatchedReading = {
      ...matched,
      lines: matched.lines.map((line, i) => ({
        ...line,
        match: { productId: input.lines[i]!.productId, label: input.lines[i]!.label, code: input.lines[i]!.code, uom: input.lines[i]!.uom, score: 1, method: 'manual' as const, suggestions: [] },
        issues: line.issues.filter((issue) => issue.code !== 'no_product_match'),
      })),
      ...(input.supplierId ? { supplier: { id: input.supplierId, label: input.party, score: 1, suggestions: [] } } : {}),
    };
    return this.keep(input, reading, chosen, 'USER_FORM');
  }

  private async keep(
    input: { user: RequestUser; companyId: string; conversationId: string; turnId?: string },
    reading: Reading,
    matched: MatchedReading,
    derivation: 'USER_TEXT' | 'USER_FORM' = 'USER_TEXT',
  ): Promise<number> {
    const conversation = await this.prisma.conversation.findUnique({ where: { id: input.conversationId }, select: { userChannelLink: { select: { channel: true } } } });
    const saved = await this.store.save({
      companyId: input.companyId,
      userId: input.user.id,
      conversationId: input.conversationId,
      turnId: input.turnId ?? null,
      derivation,
      source: conversation?.userChannelLink.channel === 'WHATSAPP' ? 'WHATSAPP' : 'WEB',
      images: [],
      reading,
      matched,
      model: 'typed',
      costMicros: 0,
    });
    return saved.number;
  }
}
