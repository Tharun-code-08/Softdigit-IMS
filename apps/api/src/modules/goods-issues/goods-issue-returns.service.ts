import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, DocumentStatus, Prisma, TransactionType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, requireCompanyId } from '../../common/utils/shop-scope';
import { assertNotFuture } from '../../common/utils/date-guards';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, setIdempotentResult } from '../../common/utils/idempotency';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { LEDGER_PORT, type LedgerPort } from '../../common/ledger-port/ledger-port';
import { stockValuesByCategory } from '../../common/ledger-port/stock-category';
import { DocumentNumberService } from '../stock/document-number.service';
import { StockValuationService } from '../stock/stock-valuation.service';
import { AuditService } from '../audit/audit.service';
import { assertProductsInShopCompany, isReplayedPost, postIdempotency, postIdempotencyResult } from '../stock/stock-document-guards';
import { toStockIssueLines } from '../units/unit-conversion';
import {
  NOT_RETURNABLE_ISSUE_TYPES,
  RETURN_CONDITIONS,
  allocateReturn,
  isWrittenOff,
  type OutstandingIssue,
  type ReturnCondition,
} from './goods-issue-return-allocation';

type Db = Prisma.TransactionClient | PrismaService;

export type ReturnLineInput = {
  productId: string;
  quantity: number;
  /** The unit as written ("400 g"); converted to the product's own unit. Empty means that unit already. */
  uom?: string | null;
  condition: ReturnCondition;
  /** The goods issue the paper names for this line, if it does. */
  giNumber?: string | null;
};

export type CreateGoodsIssueReturnInput = {
  shopId: string;
  returnDate: string;
  remarks?: string;
  source?: string;
  items: ReturnLineInput[];
};

const MAX_LINES = 100;

/**
 * Unused stock coming back to the warehouse against goods issues (from a shop or department at the end of the day).
 *
 * - A return may be more than one line and span several issues; each line is placed on the issue lines it goes back
 *   against, and what an issue line has had returned is the sum of its posted return lines.
 * - It is never more than issued minus earlier returns: checked when the draft is made, and again when it posts,
 *   under a row lock on the issue lines, so two returns cannot both take the same stock.
 * - Stock comes back at the cost it left at. Good and opened stock goes on the shelf; damaged and expired stock comes
 *   back and is written off at once to damaged stock, so it is never sellable.
 * - Posting announces the return to the books (credits the account the issue was charged to).
 */
@Injectable()
export class GoodsIssueReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbers: DocumentNumberService,
    private readonly valuation: StockValuationService,
    private readonly audit: AuditService,
    @Inject(LEDGER_PORT) private readonly ledger: LedgerPort,
  ) {}

  /**
   * What each product has out against posted goods issues at a warehouse, newest issue first, and how much of each
   * issue line can still come back. Issues made as damage or as a transfer are left out (that stock is not coming back).
   */
  async outstanding(db: Db, shopId: string, productIds: string[]): Promise<Map<string, OutstandingIssue[]>> {
    const ids = [...new Set(productIds)];
    const out = new Map<string, OutstandingIssue[]>();
    if (!ids.length) return out;
    const rows = await db.goodsIssueItem.findMany({
      where: { productId: { in: ids }, header: { shopId, status: DocumentStatus.POSTED, issueType: { notIn: [...NOT_RETURNABLE_ISSUE_TYPES] } } },
      select: {
        id: true,
        productId: true,
        quantity: true,
        uom: true,
        header: { select: { giNumber: true, giDate: true, issueType: true } },
        returnItems: { where: { header: { status: DocumentStatus.POSTED } }, select: { quantity: true } },
      },
      orderBy: [{ header: { giDate: 'desc' } }, { createdAt: 'desc' }],
    });
    for (const row of rows) {
      const returned = row.returnItems.reduce((sum, r) => sum.add(r.quantity), new Prisma.Decimal(0));
      const outstanding = row.quantity.sub(returned);
      const list = out.get(row.productId) ?? [];
      list.push({
        giItemId: row.id,
        giNumber: row.header.giNumber,
        giDate: row.header.giDate.toISOString().slice(0, 10),
        issueType: row.header.issueType,
        uom: row.uom,
        issued: row.quantity.toNumber(),
        returned: returned.toNumber(),
        outstanding: outstanding.gt(0) ? outstanding.toNumber() : 0,
      });
      out.set(row.productId, list);
    }
    return out;
  }

  async create(user: RequestUser, input: CreateGoodsIssueReturnInput, idempotencyKey?: string) {
    assertShopScope(user, input.shopId);
    const returnDate = new Date(input.returnDate);
    assertNotFuture(returnDate);
    if (!input.items.length) throw new BadRequestException('A return needs at least one line');
    if (input.items.length > MAX_LINES) throw new BadRequestException(`A return can have at most ${MAX_LINES} lines`);
    for (const [i, line] of input.items.entries()) {
      if (!(line.quantity > 0)) throw new BadRequestException(`Line ${i + 1}: quantity must be more than zero`);
      if (!RETURN_CONDITIONS.includes(line.condition)) throw new BadRequestException(`Line ${i + 1}: condition must be one of ${RETURN_CONDITIONS.join(', ')}`);
    }
    const idemKey = idempotencyKey?.trim() ? `goods-issue-return:create:${idempotencyKey.trim()}` : undefined;
    const idemScope = user.companyId ? `company:${user.companyId}` : `user:${user.id}`;
    const fingerprint = idempotencyFingerprint(input);

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const prior = await getIdempotentResult<{ goodsIssueReturnId: string; fingerprint?: string }>(tx, idemKey, idemScope);
      assertIdempotentPayload(prior, fingerprint);
      if (prior?.goodsIssueReturnId) {
        const existing = await tx.goodsIssueReturn.findUnique({ where: { id: prior.goodsIssueReturnId }, include: { items: true } });
        if (existing) {
          assertShopScope(user, existing.shopId);
          return existing;
        }
      }
      const productIds = input.items.map((l) => l.productId);
      await assertProductsInShopCompany(tx, input.shopId, productIds);
      const products = await tx.product.findMany({ where: { id: { in: productIds } }, select: { id: true, description: true, productCode: true, isSerialised: true, expiryTracking: true, isActive: true } });
      const byId = new Map(products.map((p) => [p.id, p]));
      const label = (id: string) => byId.get(id)?.description ?? 'this product';
      const problems: string[] = [];
      for (const [i, line] of input.items.entries()) {
        const p = byId.get(line.productId);
        if (p?.isSerialised) problems.push(`Line ${i + 1} (${label(line.productId)}): tracked by serial number, so it cannot be returned by quantity`);
        if (p?.expiryTracking === 'MANDATORY') problems.push(`Line ${i + 1} (${label(line.productId)}): needs its batch and expiry date, so it cannot be returned by quantity`);
      }
      if (problems.length) throw new BadRequestException(problems.join('; '));

      // The unit written ("400 g") in the product's own unit, and a unit it is not kept in refused.
      const converted = await toStockIssueLines(tx, requireCompanyId(user), input.items.map((l) => ({ ...l, uom: l.uom ?? '' })), { strict: true });
      const outstanding = await this.outstanding(tx, input.shopId, productIds);
      const placed = allocateReturn(converted.map((l) => ({ productId: l.productId, quantity: l.quantity, giRef: l.giNumber ?? null })), outstanding, label);
      if (placed.problems.size) {
        throw new BadRequestException([...placed.problems].map(([i, why]) => `Line ${i + 1}: ${why}`).join('; '));
      }

      const returnNumber = await this.numbers.nextConfiguredShopScopedNumber(tx, { shopId: input.shopId, docType: 'GIR', date: returnDate });
      const created = await tx.goodsIssueReturn.create({
        data: {
          returnNumber,
          returnDate,
          shopId: input.shopId,
          remarks: input.remarks?.trim() || null,
          source: input.source ?? null,
          status: DocumentStatus.DRAFT,
          createdById: user.id,
          items: {
            create: placed.allocations.map((a) => ({
              giItemId: a.giItemId,
              productId: a.productId,
              quantity: new Prisma.Decimal(a.quantity),
              uom: converted[a.requestIndex]!.uom,
              condition: converted[a.requestIndex]!.condition,
            })),
          },
        },
        include: { items: true },
      });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'GOODS_ISSUE_RETURN', entityId: created.id, newValues: { returnNumber, shopId: input.shopId, itemCount: created.items.length } }, tx);
      await setIdempotentResult(tx, idemKey, { goodsIssueReturnId: created.id, fingerprint }, user.id, idemScope);
      return created;
    });
  }

  async get(user: RequestUser, id: string) {
    const row = await this.prisma.goodsIssueReturn.findUnique({ where: { id }, include: { items: { include: { product: true } }, shop: true } });
    if (!row) throw new NotFoundException('Goods issue return not found');
    assertShopScope(user, row.shopId);
    return row;
  }

  async post(user: RequestUser, id: string, idempotencyKey?: string) {
    const header = await this.get(user, id);
    const idem = postIdempotency(user, 'goods-issue-return', id, idempotencyKey);
    if (header.status === DocumentStatus.POSTED) {
      // A retried post (same client key) gets the posted document, not a conflict.
      if (await isReplayedPost(this.prisma, idem)) return header;
      throw new ConflictException('This goods issue return is already posted');
    }
    assertNotFuture(header.returnDate);
    try {
      await this.postInTransaction(user, id, idem);
    } catch (error) {
      if (error instanceof ConflictException && (await isReplayedPost(this.prisma, idem))) return this.get(user, id);
      throw error;
    }
    return this.get(user, id);
  }

  private async postInTransaction(user: RequestUser, id: string, idem: ReturnType<typeof postIdempotency>): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Claim the document first: a concurrent post waits on this row, then finds it already posted.
      const claimed = await tx.goodsIssueReturn.updateMany({ where: { id, status: DocumentStatus.DRAFT }, data: { status: DocumentStatus.POSTED, postedAt: new Date(), updatedById: user.id } });
      if (claimed.count === 0) throw new ConflictException('This goods issue return is already posted');
      const ret = await tx.goodsIssueReturn.findUniqueOrThrow({ where: { id }, include: { items: { include: { giItem: { include: { header: true } }, product: true } } } });

      // The issue lines this return goes back against are locked, in a fixed order, so two returns cannot both take the same stock.
      const giItemIds = [...new Set(ret.items.map((i) => i.giItemId))].sort();
      if (giItemIds.length) await tx.$queryRaw`SELECT id FROM goods_issue_items WHERE id = ANY(${giItemIds}::uuid[]) ORDER BY id FOR UPDATE`;
      // Read after the locks above, so it includes every return posted before this one.
      const earlier = giItemIds.length
        ? await tx.goodsIssueReturnItem.groupBy({ by: ['giItemId'], _sum: { quantity: true }, where: { giItemId: { in: giItemIds }, header: { status: DocumentStatus.POSTED, id: { not: id } } } })
        : [];
      const earlierOf = new Map(earlier.map((row) => [row.giItemId, row._sum.quantity]));
      for (const giItemId of giItemIds) {
        const issueLine = ret.items.find((i) => i.giItemId === giItemId)!.giItem;
        const before = earlierOf.get(giItemId) ?? new Prisma.Decimal(0);
        const mine = ret.items.filter((i) => i.giItemId === giItemId).reduce((sum, i) => sum.add(i.quantity), new Prisma.Decimal(0));
        const total = before.add(mine);
        if (total.gt(issueLine.quantity)) {
          throw new BadRequestException(`${ret.items.find((i) => i.giItemId === giItemId)!.product.description}: ${issueLine.header.giNumber} issued ${issueLine.quantity.toString()} ${issueLine.uom} and ${before.toString()} has already come back, so ${mine.toString()} more cannot`);
        }
      }

      const method = await this.valuation.costingMethodFor(tx, ret.shopId);
      const returned = new Map<string, Prisma.Decimal>();
      const returnedByProduct = new Map<string, Prisma.Decimal>();
      const writtenOffByProduct = new Map<string, Prisma.Decimal>();
      let writtenOffValue = new Prisma.Decimal(0);
      const addProductValue = (map: Map<string, Prisma.Decimal>, productId: string, value: Prisma.Decimal | null | undefined) =>
        map.set(productId, (map.get(productId) ?? new Prisma.Decimal(0)).add(value ?? 0));
      for (const line of ret.items) {
        // Back at the cost it left at: the issue's own ledger row says what that was.
        const unitCost = await this.issuedUnitCost(tx, line.giItem.header.id, line.giItemId, ret.shopId, line.productId);
        const back = await this.valuation.postInflow(tx, {
          type: TransactionType.GOODS_RECEIPT,
          ref: ret.returnNumber,
          date: ret.returnDate,
          shopId: ret.shopId,
          productId: line.productId,
          qty: line.quantity,
          unitCost,
          method,
          remarks: `Goods issue return (${line.giItem.header.giNumber})`,
          sourceType: 'GOODS_ISSUE_RETURN',
          sourceId: ret.id,
          sourceLineId: line.id,
          idempotencyKey: `gir:${ret.id}:${line.id}`,
          userId: user.id,
        });
        const value = back.movement.value ?? new Prisma.Decimal(0);
        const key = line.giItem.header.issueType ?? '';
        returned.set(key, (returned.get(key) ?? new Prisma.Decimal(0)).add(value));
        addProductValue(returnedByProduct, line.productId, back.movement.value);
        if (isWrittenOff(line.condition as ReturnCondition)) {
          const damageNumber = await this.numbers.nextConfiguredNumber(tx, { shopId: ret.shopId, docType: 'DM', date: ret.returnDate });
          await tx.damagedStock.create({
            data: {
              damageNumber,
              damageDate: ret.returnDate,
              shopId: ret.shopId,
              productId: line.productId,
              damagedQuantity: line.quantity,
              reason: `${line.condition === 'EXPIRED' ? 'Expired' : 'Damaged'} on goods issue return ${ret.returnNumber}`,
              status: DocumentStatus.POSTED,
              postedAt: new Date(),
              createdById: user.id,
            },
          });
          const out = await this.valuation.postOutflow(tx, {
            type: TransactionType.DAMAGE,
            ref: damageNumber,
            date: ret.returnDate,
            shopId: ret.shopId,
            productId: line.productId,
            qty: line.quantity,
            method,
            remarks: `${line.condition === 'EXPIRED' ? 'Expired' : 'Damaged'} on goods issue return ${ret.returnNumber}`,
            sourceType: 'GOODS_ISSUE_RETURN',
            sourceId: ret.id,
            sourceLineId: line.id,
            idempotencyKey: `gir-dm:${ret.id}:${line.id}`,
            userId: user.id,
          });
          writtenOffValue = writtenOffValue.add(out.movement.value ?? 0);
          addProductValue(writtenOffByProduct, line.productId, out.movement.value);
        }
      }
      await this.ledger.onStockIssueReturned(tx, {
        shopId: ret.shopId,
        userId: user.id,
        returnId: ret.id,
        returnNumber: ret.returnNumber,
        returnDate: ret.returnDate,
        returned: [...returned].map(([issueType, value]) => ({ issueType: issueType || null, value })),
        returnedByCategory: await stockValuesByCategory(tx, [...returnedByProduct].map(([productId, value]) => ({ productId, value }))),
        writtenOffValue,
        writtenOffByCategory: await stockValuesByCategory(tx, [...writtenOffByProduct].map(([productId, value]) => ({ productId, value }))),
      });
      await this.audit.logTenant(user, { action: AuditAction.POST, entityType: 'GOODS_ISSUE_RETURN', entityId: ret.id, newValues: { returnNumber: ret.returnNumber, itemCount: ret.items.length } }, tx);
      await setIdempotentResult(tx, idem.key, postIdempotencyResult(idem), user.id, idem.scope);
    });
  }

  /** What one unit cost when the issue line left: its ledger row's value over its quantity; an issue made before costs were kept falls back to the current average. */
  private async issuedUnitCost(tx: Prisma.TransactionClient, giId: string, giItemId: string, shopId: string, productId: string): Promise<Prisma.Decimal> {
    const out = await tx.stockLedger.findUnique({ where: { idempotencyKey: `gi:${giId}:${giItemId}` }, select: { outQty: true, value: true } });
    if (out?.value && out.outQty.gt(0)) return out.value.div(out.outQty);
    const summary = await tx.stockSummary.findUnique({ where: { shopId_productId: { shopId, productId } }, select: { avgCost: true } });
    if (summary && summary.avgCost.gt(0)) return summary.avgCost;
    const product = await tx.product.findUnique({ where: { id: productId }, select: { purchasePrice: true } });
    return product?.purchasePrice ?? new Prisma.Decimal(0);
  }
}
