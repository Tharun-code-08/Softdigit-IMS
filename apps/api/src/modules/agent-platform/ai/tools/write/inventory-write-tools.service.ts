import { ConflictException, Injectable, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { DamagedStockService } from '@/modules/damaged-stock/damaged-stock.service';
import { ShopsService } from '@/modules/shops/shops.service';
import { AgentTaskService } from '../../../tasks/agent-task.service';
import { TaskExecutorService } from '../../../tasks/task-executor.service';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { businessToday } from '../business-date';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { ToolRefusal } from '../tool-refusal';
import { ProductFinderService, isNotFound, type FoundProduct } from '../product-finder.service';
import { allFound, readLines, stockLines } from '../order-lines';

const WRITE_OFF = 'inventory.write_off';

type WriteOffPayload = {
  shopId: string;
  productId: string;
  productLabel: string;
  damagedQuantity: number;
  reason: string;
  damageDate: string;
  remarks?: string;
};

type DamagedRow = {
  id?: string;
  damageNumber?: string;
  status?: string;
  remarks?: string | null;
  shopId?: string;
  productId?: string;
  damagedQuantity?: number | string | Prisma.Decimal;
  reason?: string;
  damageDate?: string | Date;
};

/**
 * Phase 3 write tool for stock corrections. A write-off is drafted as an
 * AgentTask; on "approve" it creates AND posts a DamagedStock entry through
 * the same service the REST API uses (shop scope, stock availability check,
 * STOCK_ADJUSTMENT ledger movement, AuditLog). Posting is included because
 * the whole point of the tool is that the approval IS the human sign-off.
 * Idempotency: the task marker is stored in remarks and checked before
 * creating, so a retried step never double-posts.
 */
@Injectable()
export class InventoryWriteToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly shops: ShopsService,
    private readonly damaged: DamagedStockService,
    private readonly finder: ProductFinderService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'write_off_stock',
      id: WRITE_OFF,
      description:
        'Draft a stock write-off (damaged / lost / expired units) for the user to approve. This REDUCES stock. ' +
        'It does NOT change stock immediately — the user must reply "approve", which then posts the write-off. ' +
        'The reason is in the person\'s words: use it as they put it (toot gaye, kharab, damaged = damaged; expired; kho gaye, chori = lost) and ask only when their words give no hint. To ADD stock use create_goods_receipt instead. For ' +
        '"set stock of X to N": first call check_stock, then write off the difference if it is a decrease, ' +
        'or advise a goods receipt if it is an increase. The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          product_id: { type: 'string' },
          product_query: { type: 'string', description: 'Product name or code, used when product_id is unknown' },
          quantity: { type: 'number', exclusiveMinimum: 0, description: 'The number the person said' },
          unit: { type: 'string', description: 'The unit written next to the quantity (kg, g, box, pkt, pcs, கிலோ...). Copy it as written and never convert it; leave it out when the person gave none' },
          reason: { type: 'string', description: 'Why the stock is being written off (damaged, lost, expired…)' },
          shop_id: { type: 'string', description: "Warehouse/shop id (defaults to the user's shop)" },
          remarks: { type: 'string' },
        },
        required: ['quantity', 'reason'],
      },
      requiredPermission: 'damage:create',
      featureFlag: 'stock',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftWriteOff(ctx, input),
    });

    this.executor.registerRunner({
      name: WRITE_OFF,
      run: async (user, payload, task, step) => {
        const data = payload as WriteOffPayload;
        const marker = `agent-task:${task.id}:${step.order}`;

        // Re-run safety: find a row this exact step already created.
        const prior = await this.findByMarker(user, data.shopId, marker);
        if (prior?.id) {
          if (!this.matchesWriteOff(prior, data, marker)) {
            throw new ConflictException('The existing write-off does not match the approved operation');
          }
          if (prior.status !== 'POSTED') await this.damaged.post(user, prior.id);
          return this.damaged.get(user, prior.id);
        }

        const created = (await this.damaged.create(user, {
          damageDate: data.damageDate,
          shopId: data.shopId,
          productId: data.productId,
          damagedQuantity: data.damagedQuantity,
          reason: data.reason,
          remarks: [data.remarks, marker].filter(Boolean).join(' | '),
        })) as DamagedRow;
        if (!created.id) throw new Error('Write-off creation returned an unexpected result shape');
        return this.damaged.post(user, created.id);
      },
      verify: (result) => {
        const row = result as DamagedRow;
        if (!row?.id || row.status !== 'POSTED') {
          throw new Error('Write-off did not reach POSTED status');
        }
      },
      describe: (result) => {
        const row = result as DamagedRow;
        return `✅ Stock write-off *${row.damageNumber ?? row.id}* posted — stock has been reduced.`;
      },
    });
  }

  /** The draft of a write-off, for the WhatsApp form: the same draft the assistant's tool makes. */
  draftWriteOffFromForm(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    return this.draftWriteOff(ctx, input);
  }

  private async draftWriteOff(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) {
      throw new Error('Stock write-off drafting is only available in a chat conversation');
    }
    const shopId = this.resolveShopId(ctx.user, input.shop_id);
    const [line] = readLines(await this.finder.open(ctx.user, { shopId }), [input]);
    if (!allFound([line!])) return line!.found;
    const settled = stockLines([line! as Parameters<typeof stockLines>[0][number]]);
    if ('clarify' in settled) return settled;
    const { found: product, quantity, shown } = settled[0]!;
    const reason = String(input.reason ?? '').trim();
    if (!reason) throw new ToolRefusal('The reason is missing. Ask why the stock is written off: damaged, expired or lost.');

    const damageDate = businessToday();
    const payload: WriteOffPayload = {
      shopId,
      productId: product.id,
      productLabel: this.label(product),
      damagedQuantity: quantity,
      reason,
      damageDate,
      ...(typeof input.remarks === 'string' && input.remarks.trim() ? { remarks: input.remarks.trim() } : {}),
    };

    const shopName = await this.shopName(ctx.user, shopId);
    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: WRITE_OFF,
      payload,
      summary: [
        `🗑️ *Stock write-off draft*`,
        `Product: ${payload.productLabel}`,
        `Quantity: ${shown === String(quantity) ? `${quantity}${product.uom ? ` ${product.uom}` : ''}` : shown}`,
        `Warehouse: ${shopName}`,
        `Reason: ${reason}`,
        '',
        '⚠️ Approving POSTS this write-off immediately — stock is reduced right away.',
        'Reply *approve* to post it, *cancel* to discard, or tell me what to change.',
      ].join('\n'),
      steps: [WRITE_OFF],
    });

    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created. The user must reply "approve" to post the write-off, "cancel" to discard, or describe changes.',
    };
  }

  private async findByMarker(user: RequestUser, shopId: string, marker: string): Promise<DamagedRow | null> {
    const result = (await this.damaged.list(user, { shop_id: shopId, take: 50 })) as { data?: DamagedRow[] };
    return (result.data ?? []).find((row) => row.remarks?.split(' | ').includes(marker)) ?? null;
  }

  private matchesWriteOff(row: DamagedRow, approved: WriteOffPayload, marker: string): boolean {
    if (row.shopId !== undefined && row.shopId !== approved.shopId) return false;
    if (row.productId !== undefined && row.productId !== approved.productId) return false;
    if (row.damagedQuantity !== undefined && Number(row.damagedQuantity) !== approved.damagedQuantity) return false;
    if (row.reason !== undefined && row.reason !== approved.reason) return false;
    const damageDate = row.damageDate instanceof Date
      ? row.damageDate.toISOString().slice(0, 10)
      : row.damageDate?.slice(0, 10);
    if (damageDate !== undefined && damageDate !== approved.damageDate) return false;
    const expectedRemarks = [approved.remarks, marker].filter(Boolean).join(' | ');
    return row.remarks === undefined || row.remarks === expectedRemarks;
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
