import { Injectable, OnModuleInit } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { GoodsIssuesService } from '@/modules/goods-issues/goods-issues.service';
import { ProductsService } from '@/modules/products/products.service';
import { ShopsService } from '@/modules/shops/shops.service';
import { PrismaService } from '@/prisma/prisma.service';
import { toStockIssueLines } from '@/modules/units/unit-conversion';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { AgentTaskService } from '../../../tasks/agent-task.service';
import { TaskExecutorService } from '../../../tasks/task-executor.service';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { businessToday } from '../business-date';
import { GOODS_ISSUE_TYPES, usageReason } from './goods-issue-usage';
import { ToolRefusal } from '../tool-refusal';
import { ProductFinderService, type FoundProduct } from '../product-finder.service';
import { allFound, notUsable, readLines, toTyped } from '../order-lines';
import { TypedReadingService } from '../../../reading/typed-reading.service';
import { stockUnitWord } from '@/modules/units/unit-words';

const CREATE_GOODS_ISSUE = 'inventory.create_goods_issue';
export { GOODS_ISSUE_TYPES };
const MAX_LINES = 50;

/** `quantity`/`uom` are in the product's stock unit (what leaves the store); `written` is what the person wrote ("400 g"). */
type GoodsIssueLine = { productId: string; productLabel: string; quantity: number; uom: string; written?: string };

type GoodsIssuePayload = {
  shopId: string;
  giDate: string;
  issueType: string;
  otherReason?: string;
  remarks?: string;
  items: GoodsIssueLine[];
};

type GoodsIssueRow = { id?: string; giNumber?: string; status?: string };

/**
 * Write tool for goods issues (stock leaving a store: production, maintenance, damage…).
 * The draft is an AgentTask; on approval the runner creates AND posts the issue through
 * GoodsIssuesService, the same path as the REST API (shop scope, stock checks, stock
 * ledger, audit). Approval is the human sign-off, so posting is part of it.
 * Idempotency: create and post both take a key derived from the task step, so a retried
 * step replays the first create and the first post instead of issuing stock twice.
 */
@Injectable()
export class GoodsIssueWriteToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly products: ProductsService,
    private readonly shops: ShopsService,
    private readonly goodsIssues: GoodsIssuesService,
    private readonly prisma: PrismaService,
    private readonly finder: ProductFinderService,
    private readonly typed: TypedReadingService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'create_goods_issue',
      id: CREATE_GOODS_ISSUE,
      description:
        'Draft a goods issue: stock leaving a store for own use, production, maintenance, a transfer, damage or ' +
        'another reason. NOT for goods sold or sent to a customer: that is create_sales_order. This REDUCES stock when approved. It does NOT change anything now — the user must approve. ' +
        `issue_type is one of: ${GOODS_ISSUE_TYPES.join(', ')} ("Others" needs other_reason). Take the type from the person's words and never ask for it: office, staff, own or personal use, sample, gift, charity = Others with other_reason as they said (or Usage for ordinary use); toot, kharab, damaged = Damage; repair = Maintenance. Ask only when the words give no hint at all. ` +
        'items: up to 50 lines of product_query (the name or code as the person wrote it: the app finds the product, so never look it up first; product_id only when you already have it) plus quantity AND unit exactly as written by the person ' +
        '("400 g" is quantity 400, unit g: never convert it yourself; where the company converts kg and g the system does it, elsewhere a unit the product is not kept in is refused). If the person wrote no unit, leave it out (the own unit of the product is used) and never ask for it. Use write_off_stock instead ' +
        'for a plain damaged/lost write-off. The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          shop_id: { type: 'string', description: "Only when the person names a store (its name or id). Leave it out otherwise: their own store is used, so never ask which store." },
          issue_type: { type: 'string', enum: [...GOODS_ISSUE_TYPES] },
          other_reason: { type: 'string', description: 'Required when issue_type is Others' },
          remarks: { type: 'string' },
          items: {
            type: 'array',
            maxItems: MAX_LINES,
            items: {
              type: 'object',
              properties: {
                product_id: { type: 'string' },
                product_query: { type: 'string', description: 'Product name or code, used when product_id is unknown' },
                quantity: { type: 'number', exclusiveMinimum: 0 },
                unit: { type: 'string', description: 'The unit written next to the quantity (g, kg, ml, l, pcs, box...). Leave out only when none was written.' },
              },
              required: ['quantity'],
            },
          },
        },
        required: ['issue_type', 'items'],
      },
      requiredPermission: 'goods_issue:create',
      featureFlag: 'stock',
      requiredModule: 'goods-issues',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => {
        // Stock leaves at once, with no order, invoice or customer on it: sending goods to a customer is a sale.
        if (input.issue_type === 'Sales Order' && !/\bSO[-\s]?\d/i.test(`${String(input.remarks ?? '')} ${String(input.other_reason ?? '')}`)) {
          throw new ToolRefusal('Goods for a customer are a sale: call create_sales_order with that customer and these items. The type "Sales Order" is only for stock leaving against an order that exists: write its number (SO-...) in remarks.');
        }
        return this.draft(ctx, input);
      },
    });

    this.executor.registerRunner({
      name: CREATE_GOODS_ISSUE,
      run: async (user, payload, task, step) => {
        const data = payload as GoodsIssuePayload;
        const key = `agent-task:${task.id}:${step.order}`;
        const created = (await this.goodsIssues.create(
          user,
          {
            giDate: data.giDate,
            shopId: data.shopId,
            issueType: data.issueType,
            ...(data.otherReason ? { otherReason: data.otherReason } : {}),
            ...(data.remarks ? { remarks: data.remarks } : {}),
            items: data.items.map((line) => ({ productId: line.productId, quantity: line.quantity, uom: line.uom })),
          },
          key,
        )) as GoodsIssueRow;
        if (!created?.id) throw new Error('Goods issue creation returned an unexpected result shape');
        if (created.status === 'POSTED') return created;
        return this.goodsIssues.post(user, created.id, key);
      },
      verify: (result) => {
        const row = result as GoodsIssueRow;
        if (!row?.id || row.status !== 'POSTED') throw new Error('Goods issue did not reach POSTED status');
      },
      describe: (result) => {
        const row = result as GoodsIssueRow;
        return `✅ Goods issue *${row.giNumber ?? row.id}* posted — the stock has left the store. You can find it under Stock → Send stock.`;
      },
    });
  }

  private async draft(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) {
      throw new Error('Goods issue drafting is only available in a chat conversation');
    }
    const issueType = String(input.issue_type ?? '').trim();
    if (!(GOODS_ISSUE_TYPES as readonly string[]).includes(issueType)) {
      throw new ToolRefusal(`issue_type must be one of: ${GOODS_ISSUE_TYPES.join(', ')}. Use "Usage" for kitchen, office or own use, and "Others" with other_reason for anything else.`);
    }
    // Usage fills its own reason (what and when), as on the web; Others must say why.
    const typedReason = typeof input.other_reason === 'string' ? input.other_reason.trim() : '';
    const otherReason = issueType === 'Usage' && !typedReason ? usageReason() : typedReason;
    if (issueType === 'Others' && !otherReason) {
      return { clarify: 'Issue type "Others" needs a reason. Ask the user why the stock is being issued.' };
    }
    const rawItems = Array.isArray(input.items) ? (input.items as Array<Record<string, unknown>>) : [];
    if (rawItems.length === 0) throw new ToolRefusal('items must list at least one product and quantity');
    if (rawItems.length > MAX_LINES) throw new ToolRefusal(`A goods issue can have at most ${MAX_LINES} lines`);

    const shopId = this.resolveShopId(ctx.user, input.shop_id);
    const read = readLines(await this.finder.open(ctx.user, { shopId }), rawItems);
    const stuck = notUsable(read);
    if (stuck) return stuck;
    if (!allFound(read)) return this.typed.draftOpen(ctx, 'goods_issue', { lines: toTyped(read, 'rate'), party: null, shopId, reason: issueType === 'Others' ? 'Usage' : issueType, remarks: [otherReason, typeof input.remarks === 'string' ? input.remarks.trim() : ''].filter(Boolean).join('. ') || undefined });
    const entered: Array<GoodsIssueLine & { unit: string }> = read.map(({ quantity, unit, found }) => ({ productId: found.id, productLabel: this.label(found), quantity, uom: unit || found.uom || 'NOS', unit: unit ?? '' }));
    // What leaves the store is counted in each product's own unit: on the Guest house template 400 g of a product kept in kg is 0.4 kg; elsewhere a unit the product is not kept in is refused.
    const converted = await toStockIssueLines(this.prisma, ctx.companyId, entered, { strict: true, word: stockUnitWord });
    const lines: GoodsIssueLine[] = converted.map((line, i) => {
      const { unit, ...rest } = entered[i]!;
      return { ...rest, quantity: line.quantity, uom: line.uom, ...(unit && unit.toUpperCase() !== line.uom.toUpperCase() ? { written: `${entered[i]!.quantity} ${unit}` } : {}) };
    });

    // Warn (do not block: posting re-checks) when a line asks for more than the store holds.
    const shortages = await this.shortages(ctx.user, shopId, lines);
    const left = await this.remaining(ctx.user, shopId, lines);

    const payload: GoodsIssuePayload = {
      shopId,
      giDate: businessToday(),
      issueType,
      ...(otherReason ? { otherReason } : {}),
      ...(typeof input.remarks === 'string' && input.remarks.trim() ? { remarks: input.remarks.trim() } : {}),
      items: lines,
    };
    const shopName = await this.shopName(ctx.user, shopId);
    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: CREATE_GOODS_ISSUE,
      payload,
      summary: [
        `📤 *Goods issue draft*`,
        `Store: ${shopName}`,
        `Type: ${issueType}${otherReason ? ` (${otherReason})` : ''}`,
        ...lines.map((line) => `- ${line.productLabel}: ${line.written ? `${line.written} = ${line.quantity} ${line.uom}` : `${line.quantity} ${line.uom}`}${left.has(line.productId) ? ` (${left.get(line.productId)} ${line.uom} left)` : ''}`),
        ...(payload.remarks ? [`Notes: ${payload.remarks}`] : []),
        ...shortages.map((text) => `⚠️ ${text}`),
        '',
        '⚠️ Approving POSTS this goods issue at once — stock goes down right away.',
        'Reply *approve* to post it, *cancel* to discard, or tell me what to change.',
      ].join('\n'),
      steps: [CREATE_GOODS_ISSUE],
    });

    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created. The user must reply "approve" to post the goods issue, "cancel" to discard, or describe changes.',
    };
  }

  /** What each product has left once this issue is posted, for the draft (2 kg on hand, 400 g issued: 1.6). Empty when the stock cannot be read. */
  private async remaining(user: RequestUser, shopId: string, lines: GoodsIssueLine[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    try {
      const totals = await this.products.stockByProduct(user, [...new Set(lines.map((l) => l.productId))], shopId);
      const issued = new Map<string, number>();
      for (const line of lines) issued.set(line.productId, (issued.get(line.productId) ?? 0) + line.quantity);
      for (const [productId, qty] of issued) {
        const onHand = totals.get(productId);
        if (onHand !== undefined && onHand >= qty) out.set(productId, Math.round((onHand - qty) * 1000) / 1000);
      }
    } catch {
      /* the draft is still useful without it */
    }
    return out;
  }

  private async shortages(user: RequestUser, shopId: string, lines: GoodsIssueLine[]): Promise<string[]> {
    try {
      const totals = await this.products.stockByProduct(user, [...new Set(lines.map((l) => l.productId))], shopId);
      const wanted = new Map<string, number>();
      for (const line of lines) wanted.set(line.productId, (wanted.get(line.productId) ?? 0) + line.quantity);
      return lines
        .filter((line, index, all) => all.findIndex((l) => l.productId === line.productId) === index)
        .filter((line) => (wanted.get(line.productId) ?? 0) > (totals.get(line.productId) ?? 0))
        .map((line) => `${line.productLabel}: only ${totals.get(line.productId) ?? 0} in stock here; posting may be refused.`);
    } catch {
      return [];
    }
  }

  private label(product: FoundProduct): string {
    return `${product.description ?? 'product'}${product.productCode ? ` (${product.productCode})` : ''}`;
  }

  private resolveShopId(user: RequestUser, requested: unknown): string {
    const shopId = (typeof requested === 'string' && requested.trim()) || user.shopId || accessibleShopIds(user)[0];
    if (!shopId) throw new ToolRefusal('No warehouse/shop is accessible for this account');
    return shopId;
  }

  private async shopName(user: RequestUser, shopId: string): Promise<string> {
    try {
      const result = await this.shops.list(user, {} as never);
      const rows = (result as { data?: Array<{ id: string; shopName?: string }> }).data ?? [];
      return rows.find((row) => row.id === shopId)?.shopName ?? shopId;
    } catch {
      return shopId;
    }
  }
}
