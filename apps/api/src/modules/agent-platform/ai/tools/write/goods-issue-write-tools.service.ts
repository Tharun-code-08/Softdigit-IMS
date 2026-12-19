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

const CREATE_GOODS_ISSUE = 'inventory.create_goods_issue';
export { GOODS_ISSUE_TYPES };
const MAX_LINES = 50;

type ProductRow = { id: string; productCode?: string; description?: string; uom?: string };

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
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'create_goods_issue',
      id: CREATE_GOODS_ISSUE,
      description:
        'Draft a goods issue: stock leaving a store for production, maintenance, a sales order, a transfer, damage or ' +
        'another reason. This REDUCES stock when approved. It does NOT change anything now — the user must approve. ' +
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
      handler: (ctx, input) => this.draft(ctx, input),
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
      throw new Error(`issue_type must be one of: ${GOODS_ISSUE_TYPES.join(', ')}`);
    }
    // Usage fills its own reason (what and when), as on the web; Others must say why.
    const typedReason = typeof input.other_reason === 'string' ? input.other_reason.trim() : '';
    const otherReason = issueType === 'Usage' && !typedReason ? usageReason() : typedReason;
    if (issueType === 'Others' && !otherReason) {
      return { clarify: 'Issue type "Others" needs a reason. Ask the user why the stock is being issued.' };
    }
    const rawItems = Array.isArray(input.items) ? (input.items as Array<Record<string, unknown>>) : [];
    if (rawItems.length === 0) throw new Error('items must list at least one product and quantity');
    if (rawItems.length > MAX_LINES) throw new Error(`A goods issue can have at most ${MAX_LINES} lines`);

    const shopId = this.resolveShopId(ctx.user, input.shop_id);
    const entered: Array<GoodsIssueLine & { unit: string }> = [];
    for (const [index, item] of rawItems.entries()) {
      const quantity = Number(item?.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) throw new Error(`Line ${index + 1}: quantity must be a positive number`);
      const product = await this.resolveProduct(ctx.user, shopId, item ?? {});
      if ('clarify' in product) return { ...product, line: index + 1 };
      const unit = typeof item?.unit === 'string' ? item.unit.trim() : '';
      entered.push({ productId: product.id, productLabel: this.label(product), quantity, uom: unit || product.uom || 'NOS', unit });
    }
    // What leaves the store is counted in each product's own unit: on the Guest house template 400 g of a product kept in kg is 0.4 kg; elsewhere a unit the product is not kept in is refused.
    const converted = await toStockIssueLines(this.prisma, ctx.companyId, entered, { strict: true });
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

  private async resolveProduct(
    user: RequestUser,
    shopId: string,
    input: Record<string, unknown>,
  ): Promise<ProductRow | { clarify: string; candidates?: unknown[] }> {
    if (typeof input.product_id === 'string' && input.product_id.trim()) {
      const product = (await this.products.get(user, input.product_id.trim())) as unknown as ProductRow;
      if (!product?.id) throw new Error('Product could not be resolved');
      return product;
    }
    const query = String(input.product_query ?? '').trim();
    if (!query) throw new Error('Each line needs product_id or product_query');
    const found = await this.products.list(user, { search: query, shop_id: shopId, limit: 5 });
    const candidates = found.data as unknown as ProductRow[];
    if (candidates.length === 0) {
      return { clarify: `No product matches "${query}" in this store. Ask the user for the exact product name or code.` };
    }
    const exact = candidates.filter(
      (c) => c.productCode?.toLowerCase() === query.toLowerCase() || c.description?.toLowerCase() === query.toLowerCase(),
    );
    if (candidates.length > 1 && exact.length !== 1) {
      return {
        clarify: `Multiple products match "${query}". Ask the user which one they mean.`,
        candidates: candidates.map((c) => ({ id: c.id, productCode: c.productCode, description: c.description })),
      };
    }
    return exact[0] ?? candidates[0];
  }

  private label(product: ProductRow): string {
    return `${product.description ?? 'product'}${product.productCode ? ` (${product.productCode})` : ''}`;
  }

  private resolveShopId(user: RequestUser, requested: unknown): string {
    const shopId = (typeof requested === 'string' && requested.trim()) || user.shopId || accessibleShopIds(user)[0];
    if (!shopId) throw new Error('No warehouse/shop is accessible for this account');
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
