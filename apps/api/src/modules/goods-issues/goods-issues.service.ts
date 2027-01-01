import { SerialNumbersService, cleanSerials } from '../serials/serial-numbers.service';
import { BadRequestException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AlertType, AuditAction, DocumentStatus, NotificationModule, NotificationPriority, Prisma, RoleName, SerialNumberStatus, TransactionType } from '@prisma/client';
import { NotificationService } from '../notifications/services/notification.service';
import * as Handlebars from 'handlebars';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, requireCompanyId, shopListWhere } from '../../common/utils/shop-scope';
import { toStockIssueLines } from '../units/unit-conversion';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { searchTerm } from '../../common/utils/list-search';
import { assertNotFuture } from '../../common/utils/date-guards';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, setIdempotentResult } from '../../common/utils/idempotency';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { DocumentNumberService } from '../stock/document-number.service';
import { StockService } from '../stock/stock.service';
import { InventoryLotService } from '../stock/inventory-lot.service';
import { StockValuationService } from '../stock/stock-valuation.service';
import { DocumentAlreadyPostedException, InsufficientStockException } from '../../common/exceptions/domain.exceptions';
import { AuditService } from '../audit/audit.service';
import { customFieldsInput } from '../../common/config/custom-field-values';
import { withCustomFieldFilter } from '../../common/config/custom-field-values';
import { LEDGER_PORT, type LedgerPort } from '../../common/ledger-port/ledger-port';
import { stockValuesByCategory } from '../../common/ledger-port/stock-category';
import {
  assertProductsInShopCompany,
  isReplayedPost,
  postIdempotency,
  postIdempotencyResult,
  type PostIdempotency,
} from '../stock/stock-document-guards';

type Line = { productId: string; quantity: number; uom: string; serialNumbers?: string[] };

type PostedGoodsIssue = Prisma.GoodsIssueHeaderGetPayload<{
  include: { items: { include: { product: true } }; shop: true };
}>;

type GoodsIssueListRow = Prisma.GoodsIssueHeaderGetPayload<{
  include: {
    shop: true;
    _count: { select: { items: true } };
  };
}>;

@Injectable()
export class GoodsIssuesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
    private readonly inventoryLots: InventoryLotService,
    private readonly notifications: NotificationService,
    private readonly valuation: StockValuationService,
    @Inject(LEDGER_PORT) private readonly ledger: LedgerPort,
    /** B3.7d: absent in unit tests that build the service by hand. */
    @Optional() private readonly serials?: SerialNumbersService,
  ) {}

  private serializeListRow(row: GoodsIssueListRow) {
    return {
      id: row.id,
      customFields: row.customFields,
      giNumber: row.giNumber,
      giDate: row.giDate.toISOString().slice(0, 10),
      shopId: row.shopId,
      issueReason: row.issueReason,
      issueType: row.issueType ?? row.issueReason,
      otherReason: row.otherReason ?? null,
      remarks: row.remarks,
      status: row.status,
      postedAt: row.postedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      itemCount: row._count.items,
      shop: row.shop
        ? {
            id: row.shop.id,
            shopName: row.shop.shopName,
            shopNumber: row.shop.shopNumber,
          }
        : undefined,
    };
  }

  /** Stock on hand of each product in the shop, for all of a document's lines at once. */
  private available(tx: Prisma.TransactionClient, shopId: string, lines: Array<{ productId: string }>) {
    return this.stock.resolveBalances(tx, shopId, lines.map((line) => line.productId));
  }

  async list(
    user: RequestUser,
    query: { cf?: string; shop_id?: string; search?: string; date_from?: string; date_to?: string; status?: DocumentStatus; cursor?: string; take?: number },
  ) {
    const take = clampTake(query.take);
    if (query.shop_id) assertShopScope(user, query.shop_id);

    const where: Prisma.GoodsIssueHeaderWhereInput = {
      shop: shopListWhere(user),
      ...(query.shop_id ? { shopId: query.shop_id } : {}),
    };
    if (query.status) where.status = query.status;
    if (query.date_from || query.date_to) {
      where.giDate = {};
      if (query.date_from) where.giDate.gte = new Date(query.date_from);
      if (query.date_to) where.giDate.lte = new Date(query.date_to);
    }
    // An issue names no party, so it is found by its number.
    const search = searchTerm(query.search);
    if (search) where.giNumber = { contains: search, mode: 'insensitive' };

    const rows = await this.prisma.goodsIssueHeader.findMany({
      where: withCustomFieldFilter(where, query.cf) as Prisma.GoodsIssueHeaderWhereInput,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        shop: true,
        _count: { select: { items: true } },
      },
    });
    const { items, meta } = buildMeta(rows, take);
    return { data: items.map((row) => this.serializeListRow(row)), meta };
  }

  async create(
    user: RequestUser,
    params: { customFields?: Record<string, unknown>; giDate: string; shopId: string; issueType?: string; issueReason?: string; otherReason?: string; remarks?: string; items: Line[] },
    idempotencyKey?: string,
  ) {
    assertShopScope(user, params.shopId);
    const giDate = new Date(params.giDate);
    assertNotFuture(giDate);
    for (const line of params.items) {
      if (line.quantity <= 0) throw new BadRequestException('Line quantities must be > 0');
    }

    const issueType = params.issueType?.trim() || params.issueReason?.trim();
    if (!issueType) {
      throw new BadRequestException('Issue type is required');
    }
    if (issueType === 'Others' && !params.otherReason?.trim()) {
      throw new BadRequestException('Please provide a reason for Others');
    }

    // A retried create (timeout on a slow connection) replays the first result.
    const idemKey = idempotencyKey?.trim() ? `goods-issue:create:${idempotencyKey.trim()}` : undefined;
    const idemScope = user.companyId ? `company:${user.companyId}` : `user:${user.id}`;
    const fingerprint = idempotencyFingerprint(params);

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const prior = await getIdempotentResult<{ goodsIssueId: string; fingerprint?: string }>(tx, idemKey, idemScope);
      assertIdempotentPayload(prior, fingerprint);
      if (prior?.goodsIssueId) {
        const existing = await tx.goodsIssueHeader.findUnique({
          where: { id: prior.goodsIssueId },
          include: { items: { include: { product: true } }, shop: true },
        });
        if (existing) {
          assertShopScope(user, existing.shopId);
          return existing;
        }
      }

      await assertProductsInShopCompany(tx, params.shopId, params.items.map((line) => line.productId));
      // "400 g" of a product kept in kg is 0.4 kg: stock is always checked and moved in the product's own unit.
      const items = await toStockIssueLines(tx, requireCompanyId(user), params.items);

      const giNumber = await this.numbers.nextConfiguredShopScopedNumber(tx, {
        shopId: params.shopId,
        docType: 'GI',
        date: giDate,
      });

      const lines = [];
      const onHand = await this.available(tx, params.shopId, items);
      for (const line of items) {
        const avail = onHand.get(line.productId) ?? new Prisma.Decimal(0);
        if (avail.lt(new Prisma.Decimal(line.quantity))) {
          const product = await tx.product.findUnique({ where: { id: line.productId } });
          throw new InsufficientStockException('Insufficient stock at creation', [
            {
              productId: line.productId,
              productCode: product?.productCode ?? line.productId,
              available: avail.toString(),
              requested: String(line.quantity),
            },
          ]);
        }
        lines.push({
          productId: line.productId,
          quantity: new Prisma.Decimal(line.quantity),
          uom: line.uom,
          availableStockSnapshot: avail,
          serialNumbers: cleanSerials(line.serialNumbers),
          createdById: user.id,
        });
      }

      const created = await tx.goodsIssueHeader.create({
        data: {
          customFields: customFieldsInput(params.customFields),
          giNumber,
          giDate,
          shopId: params.shopId,
          issueType,
          issueReason: issueType,
          otherReason: params.otherReason?.trim() || null,
          remarks: params.remarks?.trim(),
          status: DocumentStatus.DRAFT,
          createdById: user.id,
          items: { create: lines },
        },
        include: { items: { include: { product: true } }, shop: true },
      });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.CREATE,
          entityType: 'GOODS_ISSUE',
          entityId: created.id,
          newValues: { giNumber: created.giNumber, shopId: created.shopId, issueType, itemCount: lines.length },
        },
        tx,
      );
      await setIdempotentResult(tx, idemKey, { goodsIssueId: created.id, fingerprint }, user.id, idemScope);
      return created;
    });
  }

  async get(user: RequestUser, id: string) {
    const gi = await this.prisma.goodsIssueHeader.findUnique({
      where: { id },
      include: { items: { include: { product: true } }, shop: true },
    });
    if (!gi) throw new NotFoundException('Goods issue not found');
    assertShopScope(user, gi.shopId);
    return gi;
  }

  async update(user: RequestUser, id: string, dto: Partial<{ customFields: Record<string, unknown>; giDate: string; shopId: string; issueType: string; issueReason: string; otherReason?: string; remarks?: string; items: Line[] }>) {
    const existing = await this.get(user, id);
    if (existing.status !== DocumentStatus.DRAFT) throw new BadRequestException('Only DRAFT can be edited');
    if (dto.shopId) assertShopScope(user, dto.shopId);

    const giDate = dto.giDate ? new Date(dto.giDate) : existing.giDate;
    assertNotFuture(giDate);

    const nextIssueType = dto.issueType?.trim() || dto.issueReason?.trim() || existing.issueType || existing.issueReason;
    const nextOtherReason = dto.otherReason?.trim() ?? existing.otherReason;
    if (!nextIssueType) {
      throw new BadRequestException('Issue type is required');
    }
    if (nextIssueType === 'Others' && !nextOtherReason) {
      throw new BadRequestException('Please provide a reason for Others');
    }

    return this.prisma.$transaction(async (tx) => {
      // Lock the header and re-check it is still a draft: a post that committed
      // after the read above must not have its lines rewritten.
      const stillDraft = await tx.goodsIssueHeader.updateMany({
        where: { id, status: DocumentStatus.DRAFT },
        data: { updatedById: user.id },
      });
      if (stillDraft.count === 0) throw new BadRequestException('Only DRAFT can be edited');

      if (dto.items) {
        await assertProductsInShopCompany(tx, dto.shopId ?? existing.shopId, dto.items.map((line) => line.productId));
        const items = await toStockIssueLines(tx, requireCompanyId(user), dto.items);
        await tx.goodsIssueItem.deleteMany({ where: { giHeaderId: id } });
        const creates = [];
        const onHand = await this.available(tx, dto.shopId ?? existing.shopId, items);
        for (const line of items) {
          if (line.quantity <= 0) throw new BadRequestException('Line quantities must be > 0');
          const avail = onHand.get(line.productId) ?? new Prisma.Decimal(0);
          if (avail.lt(new Prisma.Decimal(line.quantity))) {
            throw new InsufficientStockException('Insufficient stock', [
              {
                productId: line.productId,
                productCode: line.productId,
                available: avail.toString(),
                requested: String(line.quantity),
              },
            ]);
          }
          creates.push({
            productId: line.productId,
            quantity: new Prisma.Decimal(line.quantity),
            uom: line.uom,
            availableStockSnapshot: avail,
            serialNumbers: cleanSerials(line.serialNumbers),
            createdById: user.id,
          });
        }
        await tx.goodsIssueItem.createMany({ data: creates.map((c) => ({ ...c, giHeaderId: id })) });
      }

      return tx.goodsIssueHeader.update({
        where: { id },
        data: {
          customFields: customFieldsInput(dto.customFields),
          giDate,
          shopId: dto.shopId ?? undefined,
          issueType: nextIssueType,
          issueReason: nextIssueType,
          otherReason: nextOtherReason ?? null,
          remarks: dto.remarks?.trim(),
          updatedById: user.id,
        },
        include: { items: { include: { product: true } }, shop: true },
      });
    });
  }

  async post(user: RequestUser, id: string, idempotencyKey?: string) {
    const header = await this.get(user, id);
    const idem = postIdempotency(user, 'goods-issue', id, idempotencyKey);
    if (header.status === DocumentStatus.POSTED) {
      // A retried post (same client key) gets the posted document, not a conflict.
      if (await isReplayedPost(this.prisma, idem)) return header;
      throw new DocumentAlreadyPostedException();
    }
    assertNotFuture(header.giDate);

    let result: { posted: PostedGoodsIssue; beforeStock: Map<string, number> };
    try {
      result = await this.postInTransaction(user, id, idem);
    } catch (error) {
      // Lost the race to a concurrent post carrying the same key: that post committed first.
      if (error instanceof DocumentAlreadyPostedException && (await isReplayedPost(this.prisma, idem))) {
        return this.get(user, id);
      }
      throw error;
    }
    const { posted, beforeStock } = result;

    // Post-commit, best-effort: notify the team when an issue pushes a product
    // at/below its per-plant minimum (only on the crossing, not repeatedly).
    await this.notifyLowStockCrossings(user, posted, beforeStock);
    return posted;
  }

  private async postInTransaction(
    user: RequestUser,
    id: string,
    idem: PostIdempotency,
  ): Promise<{ posted: PostedGoodsIssue; beforeStock: Map<string, number> }> {
    return this.prisma.$transaction(async (tx) => {
      // Claim the document before reading its lines. The conditional update takes
      // the header's row lock, so a concurrent post (or a draft edit) waits here and
      // then finds the status changed; the lines read below are the ones posted.
      // Any failure further down rolls the claim back with everything else.
      const transitioned = await tx.goodsIssueHeader.updateMany({
        where: { id, status: DocumentStatus.DRAFT },
        data: { status: DocumentStatus.POSTED, postedAt: new Date(), updatedById: user.id },
      });
      if (transitioned.count === 0) {
        throw new DocumentAlreadyPostedException();
      }

      const fresh = await tx.goodsIssueHeader.findUnique({ where: { id }, include: { items: true } });
      if (!fresh) throw new DocumentAlreadyPostedException();

      // Capture stock before issuing so we can detect a low-stock *crossing*
      // (above the threshold before, at/below after) and avoid re-notifying.
      const summaries = await tx.stockSummary.findMany({
        where: { shopId: fresh.shopId, productId: { in: fresh.items.map((line) => line.productId) } },
        select: { productId: true, currentStock: true },
      });
      const beforeStock = new Map(summaries.map((summary) => [summary.productId, Number(summary.currentStock)]));

      const failures: { productId: string; productCode: string; available: string; requested: string }[] = [];
      const onHand = await this.available(tx, fresh.shopId, fresh.items);
      const short = fresh.items.filter((line) => (onHand.get(line.productId) ?? new Prisma.Decimal(0)).lt(line.quantity));
      if (short.length) {
        const products = await tx.product.findMany({ where: { id: { in: short.map((line) => line.productId) } }, select: { id: true, productCode: true } });
        const codeOf = new Map(products.map((product) => [product.id, product.productCode]));
        for (const line of short) {
          failures.push({
            productId: line.productId,
            productCode: codeOf.get(line.productId) ?? line.productId,
            available: (onHand.get(line.productId) ?? new Prisma.Decimal(0)).toString(),
            requested: line.quantity.toString(),
          });
        }
      }
      if (failures.length) {
        throw new InsufficientStockException('Insufficient stock for posting', failures);
      }

      // B3.7d: a serialised product leaves by serial: sold on a sales issue, scrapped on a damage issue, else issued.
      const serialsCompany = this.serials ? await this.serials.companyFor(tx, fresh.shopId) : null;
      if (serialsCompany) {
        const kind = (fresh.issueType ?? fresh.issueReason ?? '').trim().toLowerCase();
        const to = kind === 'sales order' ? SerialNumberStatus.SOLD : kind === 'damage' ? SerialNumberStatus.SCRAPPED : SerialNumberStatus.ISSUED;
        for (const line of fresh.items) {
          const document = { type: 'GOODS_ISSUE', id: fresh.id, number: fresh.giNumber };
          // A sales issue is a sale: the sale date and warranty are set as on any other sale (no customer is linked).
          if (to === SerialNumberStatus.SOLD) {
            await this.serials!.sell(tx, { companyId: serialsCompany, shopId: fresh.shopId, productId: line.productId, quantity: line.quantity, serials: line.serialNumbers, customerId: null, date: fresh.giDate, document, userId: user.id, label: fresh.giNumber });
            continue;
          }
          await this.serials!.move(tx, {
            companyId: serialsCompany,
            productId: line.productId,
            quantity: line.quantity,
            serials: line.serialNumbers,
            from: [SerialNumberStatus.IN_STOCK],
            fromShopId: fresh.shopId,
            to: { status: to },
            event: to === SerialNumberStatus.SCRAPPED ? 'SCRAPPED' : 'ISSUED',
            document,
            userId: user.id,
            label: fresh.giNumber,
          });
        }
      }
      // Issued stock leaves at its cost (average, or FIFO layers consumed).
      const method = await this.valuation.costingMethodFor(tx, fresh.shopId);
      let issuedValue = new Prisma.Decimal(0);
      // The cost by product, so the books can split the stock account by category.
      const valuesByProduct = new Map<string, Prisma.Decimal>();
      for (const line of fresh.items) {
        const out = await this.valuation.postOutflow(tx, {
          type: TransactionType.GOODS_ISSUE,
          ref: fresh.giNumber,
          date: fresh.giDate,
          shopId: fresh.shopId,
          productId: line.productId,
          qty: line.quantity,
          method,
          sourceType: 'GOODS_ISSUE',
          sourceId: fresh.id,
          sourceLineId: line.id,
          idempotencyKey: `gi:${fresh.id}:${line.id}`,
          userId: user.id,
        });
        issuedValue = issuedValue.add(out.movement.value ?? 0);
        valuesByProduct.set(line.productId, (valuesByProduct.get(line.productId) ?? new Prisma.Decimal(0)).add(out.movement.value ?? 0));
        await this.inventoryLots.consumeFifo(
          tx,
          fresh.shopId,
          line.productId,
          new Prisma.Decimal(line.quantity),
        );
      }

      // Tell the books what left and why (the issue type): they charge the cost that left to the right account.
      const issueType = fresh.issueType ?? fresh.issueReason;
      await this.ledger.onStockIssued(tx, {
        shopId: fresh.shopId,
        userId: user.id,
        issueId: fresh.id,
        giNumber: fresh.giNumber,
        giDate: fresh.giDate,
        issueType,
        issuedValue,
        byCategory: await stockValuesByCategory(tx, [...valuesByProduct].map(([productId, value]) => ({ productId, value }))),
      });

      const posted = await tx.goodsIssueHeader.findUniqueOrThrow({
        where: { id },
        include: { items: { include: { product: true } }, shop: true },
      });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.POST,
          entityType: 'GOODS_ISSUE',
          entityId: posted.id,
          newValues: {
            giNumber: posted.giNumber,
            status: posted.status,
            itemCount: posted.items.length,
          },
        },
        tx,
      );
      await setIdempotentResult(tx, idem.key, postIdempotencyResult(idem), user.id, idem.scope);
      return { posted, beforeStock };
    });
  }

  private async notifyLowStockCrossings(
    user: RequestUser,
    posted: PostedGoodsIssue,
    beforeStock: Map<string, number>,
  ) {
    const companyId = posted.shop?.companyId;
    if (companyId) {
      const minOf = new Map<string, number>();
      const afterOf = new Map<string, number>();
      try {
        const where = { shopId: posted.shopId, productId: { in: posted.items.map((line) => line.productId) } };
        const [plants, summaries] = await Promise.all([
          this.prisma.productPlant.findMany({ where, select: { productId: true, minStockLevel: true } }),
          this.prisma.stockSummary.findMany({ where, select: { productId: true, currentStock: true } }),
        ]);
        for (const plant of plants) minOf.set(plant.productId, Number(plant.minStockLevel));
        for (const summary of summaries) afterOf.set(summary.productId, Number(summary.currentStock));
      } catch {
        // Never let a notification failure roll back a posted issue.
        return;
      }
      for (const line of posted.items) {
        try {
          const min = minOf.get(line.productId) ?? 0;
          if (min <= 0) continue;
          const before = beforeStock.get(line.productId) ?? 0;
          const after = afterOf.get(line.productId) ?? 0;
          if (before > min && after <= min) {
            const critical = after <= 0;
            await this.notifications.notifyRoles(
              [RoleName.INVENTORY_MANAGER, RoleName.PURCHASE_MANAGER, RoleName.OWNER, RoleName.ADMIN],
              {
                title: critical ? 'Critical Stock Alert' : 'Low Stock Alert',
                message: `${line.product.description} is ${critical ? 'out of stock' : 'below minimum stock level'}`,
                type: critical ? AlertType.CRITICAL_STOCK : AlertType.LOW_STOCK,
                module: NotificationModule.INVENTORY,
                priority: critical ? NotificationPriority.CRITICAL : NotificationPriority.HIGH,
                referenceType: 'product',
                referenceId: line.productId,
                deepLink: `/products/${line.productId}`,
              },
              companyId,
              user.id,
            );
          }
        } catch {
          // Never let a notification failure roll back a posted issue.
        }
      }
    }
  }

  async print(user: RequestUser, id: string) {
    const gi = await this.get(user, id);
    const tpl = Handlebars.compile(`<!doctype html><html><head><meta charset="utf-8"><title>{{giNumber}}</title>
      <style>body{font-family:Arial;padding:24px} table{width:100%;border-collapse:collapse} td,th{border:1px solid #ccc;padding:8px}</style>
      </head><body>
      <h2>Goods Issue {{giNumber}}</h2>
      <p>Date: {{giDate}} | Shop: {{shopName}}</p>
      <p>Reason: {{issueReason}}</p>
      <table><thead><tr><th>Product</th><th>Qty</th></tr></thead><tbody>
      {{#each lines}}<tr><td>{{code}}</td><td>{{this.qty}}</td></tr>{{/each}}
      </tbody></table>
      </body></html>`);
    return tpl({
      giNumber: gi.giNumber,
      giDate: gi.giDate.toISOString().slice(0, 10),
      shopName: gi.shop.shopName,
      issueReason: gi.issueReason,
      lines: gi.items.map((i) => ({ code: i.product.productCode, qty: i.quantity.toString() })),
    });
  }

  async remove(user: RequestUser, id: string) {
    const existing = await this.get(user, id);
    if (existing.status !== DocumentStatus.DRAFT) throw new BadRequestException('Only DRAFT can be deleted');
    // Conditional on the status, so a post that commits in between is never deleted.
    const deleted = await this.prisma.goodsIssueHeader.deleteMany({ where: { id, status: DocumentStatus.DRAFT } });
    if (deleted.count === 0) throw new BadRequestException('Only DRAFT can be deleted');
    await this.audit.logTenant(user, {
      action: AuditAction.DELETE,
      entityType: 'GOODS_ISSUE',
      entityId: id,
      oldValues: { giNumber: existing.giNumber, shopId: existing.shopId, status: existing.status },
    });
    return { ok: true };
  }
}

